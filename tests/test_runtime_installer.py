import hashlib
import importlib.util
import json
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

SOURCE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('runtime_installer', SOURCE / 'scripts/install-runtime-guided.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InstallerTests(unittest.TestCase):
    def test_select_network_prefers_compose_default(self):
        networks = {'cloudtak_default': {'Aliases': ['api']},
                    'infratak': {'Aliases': ['cloudtak-api-1', 'api']}}
        self.assertEqual(installer.select_network(networks, 'cloudtak'), 'cloudtak_default')

    def test_network_requires_alias_and_handles_ambiguous(self):
        with self.assertRaises(installer.InstallError):
            installer.select_network({'net': {'Aliases': []}}, 'cloudtak')
        with self.assertRaises(installer.InstallError):
            installer.select_network({'one': {'Aliases': ['api']},
                                      'two': {'Aliases': ['api']}}, 'cloudtak')
        self.assertEqual(installer.select_network({'solo': {'Aliases': ['api']}}, 'cloudtak'), 'solo')

    def test_discovery_prefers_non_internal_compose_network(self):
        container = {'Name': '/cloudtak-api-1', 'Config': {'Labels': {'com.docker.compose.project':'cloudtak'}},
                     'NetworkSettings': {'Networks': {'cloudtak_default': {'Aliases':['api']},
                                                       'infratak': {'Aliases':['api']}}}}
        def discover_with(internal_default):
            def fake_run(args, **kwargs):
                if args[:2] == ['docker', 'ps']:
                    value = 'abc\n'
                elif args[:2] == ['docker', 'inspect']:
                    value = json.dumps([container])
                else:
                    value = json.dumps([{'Internal': internal_default and args[-1] == 'cloudtak_default'}])
                return subprocess.CompletedProcess(args, 0, value, '')
            with mock.patch.object(installer, 'run', side_effect=fake_run):
                return installer.discover_api()
        self.assertEqual(discover_with(False), ('cloudtak-api-1', 'cloudtak_default'))
        self.assertEqual(discover_with(True), ('cloudtak-api-1', 'infratak'))

    def test_hostname_rejects_unsafe_inputs(self):
        for valid in ('map.example.org', 'tak-1.example.org'):
            self.assertTrue(installer.caddy_hostname(valid))
        for invalid in ('localhost', '../map', 'https://map.example.org', 'map.example.org/path',
                        'map.example.org:443', '-foo.example.org', 'foo..org'):
            self.assertFalse(installer.caddy_hostname(invalid), invalid)

    def test_compose_values_are_serialized_safely(self):
        import yaml
        data = yaml.safe_load(installer.compose_text(Path('/var/lib/some path'), 'cloudtak_default', 'fresh-volume'))
        self.assertEqual(data['services']['gateway']['ports'], ['127.0.0.1:8782:8782'])
        self.assertEqual(data['volumes']['chatter_data']['name'], 'fresh-volume')
        self.assertEqual(data['networks']['cloudtak']['name'], 'cloudtak_default')

    def make_package(self, root):
        for name in installer.REQUIRED_FILES:
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name == installer.RUNTIME_TAR:
                target.write_bytes((SOURCE / 'runtime/dist' / name).read_bytes())
            else:
                target.write_bytes((SOURCE / name).read_bytes())
        manifest = {name: hashlib.sha256((root / name).read_bytes()).hexdigest()
                    for name in installer.REQUIRED_FILES}
        (root / 'package-checksums.json').write_text(json.dumps(manifest))
        installer.RUNTIME_HASH = manifest[installer.RUNTIME_TAR]

    def test_package_rejects_modified_gateway(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            self.make_package(root)
            installer.verify_package(root)
            (root / 'gateway/server.mjs').write_text('changed')
            with self.assertRaises(installer.InstallError):
                installer.verify_package(root)

    def test_package_rejects_a_different_runtime_even_if_manifest_is_changed(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            self.make_package(root)
            (root / installer.RUNTIME_TAR).write_bytes(b'not the expected plugin')
            manifest = json.loads((root / 'package-checksums.json').read_text())
            manifest[installer.RUNTIME_TAR] = hashlib.sha256((root / installer.RUNTIME_TAR).read_bytes()).hexdigest()
            (root / 'package-checksums.json').write_text(json.dumps(manifest))
            with self.assertRaises(installer.InstallError):
                installer.verify_package(root)

    def test_guided_archive_contains_matching_plugin_and_license_sources(self):
        archive = SOURCE / 'runtime/dist' / f'chatter-guided-{installer.VERSION}.zip'
        prefix = f'chatter-guided-{installer.VERSION}/'
        with zipfile.ZipFile(archive) as packaged:
            names = set(packaged.namelist())
            for name in ('LICENSE', 'README.md', 'INSTALL.md', 'docs/Chatter-Quick-Start.pdf', 'ADMIN-GUIDE.md', 'USER-GUIDE.md',
                         'TROUBLESHOOTING.md', 'SECURITY.md', 'INFRATAK-CADDY.md', 'THIRD-PARTY-NOTICES.md',
                         'CONTRIBUTING.md', 'server/SESSION-CONTRACT.md',
                         'docs/CODEC-PROVENANCE.md', 'source/scripts/verify-codec-wasm.mjs',
                         'licenses/ws-MIT.txt', 'runtime/vendor-src/puff/puff.c',
                         'licenses/container-base/alpine-packages.json', 'licenses/container-base/runtime-package-metadata.json',
                         'licenses/container-base/node-LICENSE.txt',
                         'source/runtime/vendor-src/puff/puff.c', 'source/scripts/build-quickstart-pdf.py',
                         'gateway/session-monitor.mjs'):
                self.assertIn(prefix + name, names)
            self.assertEqual(packaged.read(prefix + 'docs/Chatter-Quick-Start.pdf'),
                             (SOURCE / 'runtime/dist/Chatter-Quick-Start.pdf').read_bytes())
            codec_sources = ('opus-decoder-0.7.12-upstream-source.tar.gz',
                             'libopus-ddbe483-upstream-source.tar.gz')
            if any((SOURCE / 'runtime/dist' / name).is_file() for name in codec_sources):
                for name in codec_sources:
                    original = (SOURCE / 'runtime/dist' / name).read_bytes()
                    self.assertEqual(packaged.read(prefix + 'upstream-source/' + name), original)
            checksums = json.loads(packaged.read(prefix + 'package-checksums.json'))
            for name, expected in checksums.items():
                self.assertEqual(hashlib.sha256(packaged.read(prefix + name)).hexdigest(), expected)
            script = packaged.read(prefix + 'install.py').decode()
            self.assertIn(f"RUNTIME_HASH = '{checksums[installer.RUNTIME_TAR]}'", script)

    def test_dry_simulated_install_and_same_version_noop(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            package = root / 'package'
            package.mkdir()
            self.make_package(package)
            install_dir = root / 'installed'
            calls = []
            def fake_run(args, **kwargs):
                calls.append(args)
                if args[:2] == ['docker', 'ps']:
                    out = ''
                elif args[:3] == ['docker', 'volume', 'ls']:
                    out = 'existing-old-volume\n'
                else:
                    out = ''
                return subprocess.CompletedProcess(args, 0, out, '')
            class Response:
                def __enter__(self): return self
                def __exit__(self, *args): return False
                def read(self, *args): return b'{"status":"ready"}'
            with mock.patch.object(installer, 'PACKAGE_ROOT', package), \
                 mock.patch.object(installer, 'INSTALL_ROOT', install_dir), \
                 mock.patch.object(installer, 'LOCK_PATH', root/'installer.lock'), \
                 mock.patch.object(installer.os, 'geteuid', return_value=0), \
                 mock.patch.object(installer, 'discover_api', return_value=('cloudtak-api-1','cloudtak_default')), \
                 mock.patch.object(installer, 'port_is_free', return_value=True), \
                 mock.patch.object(installer, 'run', side_effect=fake_run), \
                 mock.patch.object(installer.urllib.request, 'urlopen', return_value=Response()), \
                 mock.patch('builtins.input', side_effect=['y', 'n', 'n', 'n']):
                installer.main()
                metadata = json.loads((install_dir / 'install.json').read_text())
                self.assertTrue(metadata['volume'].startswith('chatter-runtime-fresh-'))
                self.assertNotEqual(metadata['volume'], 'existing-old-volume')
                self.assertEqual(metadata['network'], 'cloudtak_default')
                self.assertTrue((install_dir / 'source/gateway/server.mjs').exists())
                self.assertTrue(any('up' in call and '--build' in call for call in calls))
                prior_calls = len(calls)
                installer.main()
                self.assertFalse(any('build' in call or 'up' in call for call in calls[prior_calls:]))

    def caddy_context(self, root):
        caddyfile = root / 'Caddyfile'
        sites = root / 'sites.d'
        caddyfile.write_text(f'import {sites}/map.example.org/*.caddy\n')
        return caddyfile, sites

    def test_caddy_requires_confirmation_and_rolls_back_validation(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            caddyfile, sites = self.caddy_context(root)
            def fake_run(args, **kwargs):
                return subprocess.CompletedProcess(args, 1 if args[0]=='caddy' else 0, '', '')
            with mock.patch.object(installer, 'CADDYFILE', caddyfile), \
                 mock.patch.object(installer, 'SITES_ROOT', sites), \
                 mock.patch.object(installer.shutil, 'which', return_value='/usr/bin/example'), \
                 mock.patch.object(installer, 'run', side_effect=fake_run), \
                 mock.patch('builtins.input', return_value='no'):
                self.assertFalse(installer.caddy_change('map.example.org'))
                self.assertFalse(sites.exists())
            with mock.patch.object(installer, 'CADDYFILE', caddyfile), \
                 mock.patch.object(installer, 'SITES_ROOT', sites), \
                 mock.patch.object(installer.shutil, 'which', return_value='/usr/bin/example'), \
                 mock.patch.object(installer, 'run', side_effect=fake_run), \
                 mock.patch('builtins.input', return_value='ADD ROUTE'):
                with self.assertRaises(installer.InstallError):
                    installer.caddy_change('map.example.org')
                self.assertFalse((sites/'map.example.org'/'10-chatter-runtime.caddy').exists())

    def test_caddy_success_and_reload_failure_rollback(self):
        for reload_fails in (False, True):
            with self.subTest(reload_fails=reload_fails), tempfile.TemporaryDirectory() as t:
                root = Path(t)
                caddyfile, sites = self.caddy_context(root)
                reload_calls = []
                def fake_run(args, **kwargs):
                    if args[:2] == ['systemctl', 'reload']:
                        reload_calls.append(args)
                        return subprocess.CompletedProcess(args, int(reload_fails and len(reload_calls) == 1), '', '')
                    return subprocess.CompletedProcess(args, 0, '', '')
                with mock.patch.object(installer, 'CADDYFILE', caddyfile), \
                     mock.patch.object(installer, 'SITES_ROOT', sites), \
                     mock.patch.object(installer.shutil, 'which', return_value='/usr/bin/example'), \
                     mock.patch.object(installer, 'run', side_effect=fake_run), \
                     mock.patch('builtins.input', return_value='ADD ROUTE'):
                    target = sites/'map.example.org'/'10-chatter-runtime.caddy'
                    if reload_fails:
                        with self.assertRaises(installer.InstallError):
                            installer.caddy_change('map.example.org')
                        self.assertFalse(target.exists())
                        self.assertEqual(len(reload_calls), 2)
                    else:
                        self.assertTrue(installer.caddy_change('map.example.org'))
                        self.assertEqual(target.read_text(), installer.SNIPPET)
                        self.assertEqual(len(reload_calls), 1)

    def test_existing_caddy_route_not_replaced(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            caddyfile, sites = self.caddy_context(root)
            site = sites/'map.example.org'
            site.mkdir(parents=True)
            old = site/'10-chatter.caddy'
            old.write_text('handle /chatter/* {\n}\n')
            with mock.patch.object(installer, 'CADDYFILE', caddyfile), \
                 mock.patch.object(installer, 'SITES_ROOT', sites), \
                 mock.patch.object(installer.shutil, 'which', return_value='/usr/bin/example'), \
                 mock.patch.object(installer, 'run', return_value=subprocess.CompletedProcess([],0,'','')):
                with self.assertRaises(installer.InstallError):
                    installer.caddy_change('map.example.org')
                self.assertEqual(old.read_text(), 'handle /chatter/* {\n}\n')


class GuestCaddyTests(unittest.TestCase):
    def context(self, root):
        sites = root / 'sites.d'
        caddyfile = root / 'Caddyfile'
        caddyfile.write_text('meshrelay.example.org {\n'
                             f'    import {sites}/meshrelay.example.org/*.caddy\n'
                             '    route {\n'
                             '        forward_auth 127.0.0.1:9090\n'
                             '        reverse_proxy 127.0.0.1:8187\n'
                             '    }\n}\n')
        return caddyfile, sites

    def run_case(self, root, answers, fail=None):
        caddyfile, sites = self.context(root)
        calls = []
        def fake_run(args, **kwargs):
            calls.append(args)
            bad = (fail == 'validate' and args[0] == 'caddy') or (
                fail == 'reload' and args[:2] == ['systemctl', 'reload']
                and sum(c[:2] == ['systemctl', 'reload'] for c in calls) == 1)
            return subprocess.CompletedProcess(args, int(bad), '', '')
        return (mock.patch.object(installer, 'CADDYFILE', caddyfile),
                mock.patch.object(installer, 'SITES_ROOT', sites),
                mock.patch.object(installer.shutil, 'which', return_value='/usr/bin/caddy'),
                mock.patch.object(installer, 'run', side_effect=fake_run),
                mock.patch('builtins.input', side_effect=answers), sites, calls)

    def test_guest_route_requires_confirmation_and_preserves_other_files(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            a, b, c, d, e, sites, calls = self.run_case(root, ['', 'ADD GUEST ROUTE'])
            with a, b, c, d, e:
                self.assertFalse(installer.caddy_guest_change('meshrelay.example.org'))
                self.assertFalse(sites.exists())
                self.assertTrue(installer.caddy_guest_change('meshrelay.example.org'))
                path = sites / 'meshrelay.example.org/20-chatter-guest-ws.caddy'
                self.assertEqual(path.read_text(), installer.GUEST_SNIPPET)
                self.assertTrue(installer.caddy_guest_change('meshrelay.example.org'))
                self.assertEqual(sum(call[:2] == ['systemctl', 'reload'] for call in calls), 1)

    def test_guest_route_rolls_back_validation_and_reload_failure(self):
        for failure in ('validate', 'reload'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as t:
                a, b, c, d, e, sites, calls = self.run_case(Path(t), ['ADD GUEST ROUTE'], failure)
                with a, b, c, d, e:
                    with self.assertRaises(installer.InstallError):
                        installer.caddy_guest_change('meshrelay.example.org')
                    self.assertFalse((sites / 'meshrelay.example.org/20-chatter-guest-ws.caddy').exists())
                    self.assertEqual(sum(call[:2] == ['systemctl', 'reload'] for call in calls),
                                     2 if failure == 'reload' else 0)

    def test_existing_or_unrecognized_guest_routes_are_not_overwritten(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            a, b, c, d, e, sites, calls = self.run_case(root, [])
            site = sites / 'meshrelay.example.org'
            site.mkdir(parents=True)
            existing = site / 'custom.caddy'
            existing.write_text('handle /ws/guest {\n}\n')
            with a, b, c, d, e:
                with self.assertRaises(installer.InstallError):
                    installer.caddy_guest_change('meshrelay.example.org')
                self.assertEqual(existing.read_text(), 'handle /ws/guest {\n}\n')
                with self.assertRaises(installer.InstallError):
                    installer.caddy_guest_change('other.example.org')

    def test_guest_route_only_does_not_install_or_update_gateway(self):
        with tempfile.TemporaryDirectory() as t, \
             mock.patch.object(installer, 'LOCK_PATH', Path(t) / 'lock'), \
             mock.patch.object(installer.os, 'geteuid', return_value=0), \
             mock.patch.object(installer, 'verify_package') as verify, \
             mock.patch.object(installer, 'offer_guest_route') as offer, \
             mock.patch.object(installer, 'run_installer') as full:
            installer.main(['--guest-route-only'])
            verify.assert_called_once()
            offer.assert_called_once()
            full.assert_not_called()


class ManagedUpdateTests(unittest.TestCase):
    def test_installer_rejects_a_concurrent_update(self):
        with tempfile.TemporaryDirectory() as t, \
             mock.patch.object(installer, 'LOCK_PATH', Path(t)/'installer.lock'):
            with installer.installer_lock():
                with self.assertRaisesRegex(installer.InstallError, 'already running'):
                    with installer.installer_lock():
                        self.fail('A second installer acquired the lock')
            with installer.installer_lock():
                pass

    def fixture(self, root):
        install = root / 'installed'
        install.mkdir()
        source = install / 'source'
        source.mkdir()
        metadata = {'version': '0.3.0-dev.2', 'volume': 'old-volume',
                    'network': 'cloudtak_default', 'api': 'cloudtak-api-1'}
        (install / 'compose.yaml').write_text(installer.compose_text(source, metadata['network'], metadata['volume']))
        (install / 'install.json').write_text(json.dumps(metadata) + '\n')
        volume_root = root / 'volumes'
        previous = volume_root / 'old-volume'
        previous.mkdir(parents=True)
        (previous / 'chatter-config.json').write_text('{"test":"settings"}\n')
        (previous / 'device-cookie-key').write_text('synthetic-test-key\n')
        package = root / 'package'
        package.mkdir()
        InstallerTests().make_package(package)
        return install, metadata, volume_root, package

    def simulate_update(self, root, fail_at=None):
        install, metadata, volume_root, package = self.fixture(root)
        calls = []
        active = {'volume': metadata['volume']}
        original_config = (install / 'compose.yaml').read_text()
        original_info = (install / 'install.json').read_text()

        def fake_run(args, **kwargs):
            calls.append(args)
            if args[:3] == ['docker', 'volume', 'ls']:
                out = '\n'.join(p.name for p in volume_root.iterdir())
            elif args[:3] == ['docker', 'volume', 'create']:
                (volume_root / args[-1]).mkdir()
                out = args[-1] + '\n'
            else:
                out = ''
            if 'build' in args and fail_at == 'build':
                raise installer.InstallError('synthetic build failure')
            if 'up' in args:
                import yaml
                config = Path(args[args.index('--file') + 1])
                volume = yaml.safe_load(config.read_text())['volumes']['chatter_data']['name']
                if fail_at == 'new-start' and volume != metadata['volume']:
                    raise installer.InstallError('synthetic startup failure')
                if fail_at == 'rollback' and volume in (metadata['volume'], 'chatter-runtime-update-0123456789abcdef'):
                    raise installer.InstallError('synthetic startup failure')
                active['volume'] = volume
            return subprocess.CompletedProcess(args, 0, out, '')

        def copy_volume(old, new, _image):
            if fail_at == 'copy':
                raise installer.InstallError('synthetic copy failure')
            for item in (volume_root / old).iterdir():
                shutil.copy2(item, volume_root / new / item.name)

        patches = (
            mock.patch.object(installer, 'INSTALL_ROOT', install),
            mock.patch.object(installer, 'PACKAGE_ROOT', package),
            mock.patch.object(installer, 'run', side_effect=fake_run),
            mock.patch.object(installer, 'inspect_managed_gateway', return_value='sha256:' + 'a' * 64),
            mock.patch.object(installer, 'copy_and_verify_volume', side_effect=copy_volume),
            mock.patch.object(installer, 'check_local_health'),
            mock.patch.object(installer.secrets, 'token_hex', return_value='0123456789abcdef'),
            mock.patch('builtins.input', return_value='UPDATE'),
        )
        return install, metadata, volume_root, calls, active, original_config, original_info, patches

    def test_update_copies_data_and_retains_previous_volume(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as t:
            install, metadata, volumes, calls, active, old_config, old_info, patches = self.simulate_update(Path(t))
            with ExitStack() as stack:
                for patch in patches: stack.enter_context(patch)
                checked = installer.read_managed_installation()
                installer.update_managed_installation(checked, 'cloudtak-api-1', 'cloudtak_default')
                updated = installer.read_managed_installation()
            self.assertEqual(updated['version'], installer.VERSION)
            self.assertEqual(updated['previous_volume'], 'old-volume')
            self.assertEqual(active['volume'], updated['volume'])
            for name in ('chatter-config.json', 'device-cookie-key'):
                self.assertEqual((volumes/'old-volume'/name).read_bytes(), (volumes/updated['volume']/name).read_bytes())
            self.assertTrue((volumes/'old-volume').exists())
            self.assertFalse((install/'update-in-progress.json').exists())
            self.assertEqual((install/'rollbacks/0123456789abcdef/compose.yaml').read_text(), old_config)
            self.assertEqual((install/'rollbacks/0123456789abcdef/install.json').read_text(), old_info)
            self.assertTrue(any('stop' in call for call in calls))
            self.assertFalse(any(call[0] in ('caddy', 'systemctl') for call in calls))

    def test_failed_update_restores_previous_gateway_and_retains_both_volumes(self):
        from contextlib import ExitStack
        for failure in ('copy', 'new-start'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as t:
                install, metadata, volumes, calls, active, old_config, old_info, patches = self.simulate_update(Path(t), failure)
                with ExitStack() as stack:
                    for patch in patches: stack.enter_context(patch)
                    with self.assertRaisesRegex(installer.InstallError, 'previous gateway was restored'):
                        installer.update_managed_installation(installer.read_managed_installation(), 'cloudtak-api-1', 'cloudtak_default')
                self.assertEqual(active['volume'], 'old-volume')
                self.assertEqual((install/'compose.yaml').read_text(), old_config)
                self.assertEqual((install/'install.json').read_text(), old_info)
                self.assertEqual((volumes/'old-volume/device-cookie-key').read_text(), 'synthetic-test-key\n')
                self.assertTrue((volumes/'chatter-runtime-update-0123456789abcdef').exists())
                self.assertFalse((install/'update-in-progress.json').exists())

    def test_build_failure_does_not_stop_existing_gateway(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as t:
            install, metadata, volumes, calls, active, old_config, old_info, patches = self.simulate_update(Path(t), 'build')
            with ExitStack() as stack:
                for patch in patches: stack.enter_context(patch)
                with self.assertRaisesRegex(installer.InstallError, 'before interrupting'):
                    installer.update_managed_installation(installer.read_managed_installation(), 'cloudtak-api-1', 'cloudtak_default')
            self.assertFalse(any('stop' in call for call in calls))
            self.assertEqual(active['volume'], 'old-volume')
            self.assertEqual((install/'compose.yaml').read_text(), old_config)
            self.assertEqual((install/'install.json').read_text(), old_info)

    def test_failed_rollback_keeps_recovery_record_and_can_be_retried(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as t:
            install, metadata, volumes, calls, active, old_config, old_info, patches = self.simulate_update(Path(t), 'rollback')
            with ExitStack() as stack:
                for patch in patches: stack.enter_context(patch)
                with self.assertRaisesRegex(installer.InstallError, 'automatic recovery did not complete'):
                    installer.update_managed_installation(installer.read_managed_installation(), 'cloudtak-api-1', 'cloudtak_default')
                self.assertTrue((install/'update-in-progress.json').exists())
                with mock.patch.object(installer, 'run', return_value=subprocess.CompletedProcess([], 0, '', '')), \
                     mock.patch('builtins.input', return_value='RESTORE'):
                    self.assertTrue(installer.recover_interrupted_update())
                self.assertFalse((install/'update-in-progress.json').exists())
            self.assertTrue((volumes/'old-volume').exists())
            self.assertTrue((volumes/'chatter-runtime-update-0123456789abcdef').exists())

    def test_modified_compose_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as t:
            install, metadata, volume_root, package = self.fixture(Path(t))
            config = install/'compose.yaml'
            config.write_text(config.read_text() + '# local change\n')
            with mock.patch.object(installer, 'INSTALL_ROOT', install):
                with self.assertRaisesRegex(installer.InstallError, 'differs'):
                    installer.read_managed_installation()
            self.assertTrue(config.read_text().endswith('# local change\n'))

    def test_update_refuses_a_different_cloudtak_network(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as t:
            install, metadata, volumes, calls, active, old_config, old_info, patches = self.simulate_update(Path(t))
            with ExitStack() as stack:
                for patch in patches: stack.enter_context(patch)
                with self.assertRaisesRegex(installer.InstallError, 'network differs'):
                    installer.update_managed_installation(installer.read_managed_installation(), 'cloudtak-api-1', 'other-network')
            self.assertFalse(any('stop' in call or 'build' in call for call in calls))
            self.assertEqual((install/'compose.yaml').read_text(), old_config)

    def test_inspection_rejects_a_different_data_volume(self):
        metadata = {'volume': 'expected-volume', 'network': 'cloudtak_default'}
        container = {'Image': 'sha256:' + 'a' * 64, 'State': {'Running': True},
                     'Mounts': [{'Destination': '/data', 'Type': 'volume', 'Name': 'other-volume'}],
                     'NetworkSettings': {'Networks': {'cloudtak_default': {}}}}
        def fake_run(args, **kwargs):
            output = 'container\n' if args[:2] == ['docker', 'ps'] else json.dumps([container])
            return subprocess.CompletedProcess(args, 0, output, '')
        with mock.patch.object(installer, 'run', side_effect=fake_run):
            with self.assertRaisesRegex(installer.InstallError, 'volume differs'):
                installer.inspect_managed_gateway(metadata)

    def test_inspection_rejects_a_volume_shared_with_another_running_container(self):
        metadata = {'volume': 'expected-volume', 'network': 'cloudtak_default'}
        container = {'Image': 'sha256:' + 'a' * 64, 'State': {'Running': True},
                     'Mounts': [{'Destination': '/data', 'Type': 'volume', 'Name': 'expected-volume'}],
                     'NetworkSettings': {'Networks': {'cloudtak_default': {}}}}
        def fake_run(args, **kwargs):
            if args[:2] == ['docker', 'inspect']:
                output = json.dumps([container])
            elif '--filter' in args and 'volume=expected-volume' in args:
                output = 'gateway\nother-container\n'
            else:
                output = 'gateway\n'
            return subprocess.CompletedProcess(args, 0, output, '')
        with mock.patch.object(installer, 'run', side_effect=fake_run):
            with self.assertRaisesRegex(installer.InstallError, 'Another running container'):
                installer.inspect_managed_gateway(metadata)

    def test_volume_verifier_detects_corrupted_content(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            old = root/'old'; old.mkdir()
            (old/'device-cookie-key').write_text('synthetic-test-key\n')
            new = root/'new'; shutil.copytree(old, new, copy_function=shutil.copy2)
            script = installer.COPY_VERIFY_JS.replace("check('/previous','/updated')", 'check(process.argv[1],process.argv[2])')
            ok = subprocess.run(['node', '-e', script, str(old), str(new)], capture_output=True)
            self.assertEqual(ok.returncode, 0, ok.stderr.decode())
            (new/'device-cookie-key').write_text('different-test-key\n')
            bad = subprocess.run(['node', '-e', script, str(old), str(new)], capture_output=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertNotIn(b'synthetic-test-key', bad.stderr)

if __name__ == '__main__':
    unittest.main()
