import hashlib
import importlib.util
import json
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
            for name in ('LICENSE', 'INSTALL.md', 'INFRATAK-CADDY.md', 'THIRD-PARTY-NOTICES.md',
                         'licenses/ws-MIT.txt', 'runtime/vendor-src/puff/puff.c',
                         'source/runtime/vendor-src/puff/puff.c', 'gateway/session-monitor.mjs'):
                self.assertIn(prefix + name, names)
            checksums = json.loads(packaged.read(prefix + 'package-checksums.json'))
            for name, expected in checksums.items():
                self.assertEqual(hashlib.sha256(packaged.read(prefix + name)).hexdigest(), expected)
            script = packaged.read(prefix + 'install.py').decode()
            self.assertIn(f"RUNTIME_HASH = '{checksums[installer.RUNTIME_TAR]}'", script)

    def test_dry_simulated_install_and_existing_install_refusal(self):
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
                 mock.patch.object(installer.os, 'geteuid', return_value=0), \
                 mock.patch.object(installer, 'discover_api', return_value=('cloudtak-api-1','cloudtak_default')), \
                 mock.patch.object(installer, 'port_is_free', return_value=True), \
                 mock.patch.object(installer, 'run', side_effect=fake_run), \
                 mock.patch.object(installer.urllib.request, 'urlopen', return_value=Response()), \
                 mock.patch('builtins.input', side_effect=['y', 'n']):
                installer.main()
                metadata = json.loads((install_dir / 'install.json').read_text())
                self.assertTrue(metadata['volume'].startswith('chatter-runtime-fresh-'))
                self.assertNotEqual(metadata['volume'], 'existing-old-volume')
                self.assertEqual(metadata['network'], 'cloudtak_default')
                self.assertTrue((install_dir / 'source/gateway/server.mjs').exists())
                self.assertTrue(any('up' in call and '--build' in call for call in calls))
                with self.assertRaises(installer.InstallError):
                    installer.main()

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

if __name__ == '__main__':
    unittest.main()
