"""Optional real-Docker integration test for a guided gateway update and rollback."""
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SOURCE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('docker_runtime_installer', SOURCE/'scripts/install-runtime-guided.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


def docker(*args, check=True):
    return subprocess.run(['docker', *args], text=True, check=check, stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout.strip()


@unittest.skipUnless(os.environ.get('CHATTER_RUN_DOCKER_INTEGRATION') == '1', 'real Docker integration not requested')
class DockerUpdateTests(unittest.TestCase):
    def test_update_preserves_data_and_restores_previous_volume_on_failure(self):
        project = 'chatter-update-integration-' + os.urandom(5).hex()
        network = project + '-net'
        old_volume = project + '-data'
        with tempfile.TemporaryDirectory(prefix='chatter-docker-update-') as temp:
            root = Path(temp)/'installed'
            root.mkdir()
            config = root/'compose.yaml'
            old_metadata = {'version': '0.3.0-dev.2', 'volume': old_volume,
                            'network': network, 'api': 'test-cloudtak-api'}
            created_volumes = {old_volume}
            docker('network', 'create', network)
            docker('volume', 'create', old_volume)
            try:
                with mock.patch.object(installer, 'INSTALL_ROOT', root), \
                     mock.patch.object(installer, 'PACKAGE_ROOT', SOURCE), \
                     mock.patch.object(installer, 'PROJECT', project), \
                     mock.patch('builtins.input', return_value='UPDATE'):
                    installer.copy_gateway_source(root/'source')
                    config.write_text(installer.compose_text(root/'source', network, old_volume))
                    (root/'install.json').write_text(json.dumps(old_metadata) + '\n')
                    prefix = installer.compose_prefix(config)
                    installer.run(prefix + ['up', '-d', '--build', '--wait', 'gateway'])
                    container = docker('compose', '-p', project, '-f', str(config), 'ps', '-q', 'gateway')
                    sentinel = json.dumps({'meshRelayHost':'relay.example.org','meshRelayPort':5000,
                                           'methods':{'native':True,'oidc':False,'guest':False}})
                    docker('exec', container, 'node', '-e',
                           'require("fs").writeFileSync("/data/chatter-config.json",process.argv[1],{mode:0o600})', sentinel)
                    old_key = docker('exec', container, 'cat', '/data/device-cookie-key')
                    metadata = installer.read_managed_installation()
                    installer.update_managed_installation(metadata, 'test-cloudtak-api', network)
                    updated = installer.read_managed_installation()
                    created_volumes.add(updated['volume'])
                    self.assertNotEqual(updated['volume'], old_volume)
                    self.assertEqual(updated['previous_volume'], old_volume)
                    container = docker('compose', '-p', project, '-f', str(config), 'ps', '-q', 'gateway')
                    self.assertEqual(docker('exec', container, 'cat', '/data/device-cookie-key'), old_key)
                    self.assertEqual(json.loads(docker('exec', container, 'cat', '/data/chatter-config.json')), json.loads(sentinel))
                    first_volume = updated['volume']
                    with mock.patch.object(installer, 'VERSION', '0.3.0-dev.10'), \
                         mock.patch.object(installer, 'check_local_health', side_effect=[installer.InstallError('synthetic health failure'), None]):
                        with self.assertRaisesRegex(installer.InstallError, 'previous gateway was restored'):
                            installer.update_managed_installation(updated, 'test-cloudtak-api', network)
                    restored = installer.read_managed_installation()
                    self.assertEqual(restored['volume'], first_volume)
                    self.assertFalse((root/'update-in-progress.json').exists())
                    container = docker('compose', '-p', project, '-f', str(config), 'ps', '-q', 'gateway')
                    self.assertEqual(docker('exec', container, 'cat', '/data/device-cookie-key'), old_key)
                    self.assertEqual(json.loads(docker('exec', container, 'cat', '/data/chatter-config.json')), json.loads(sentinel))
            finally:
                docker('compose', '-p', project, '-f', str(config), 'down', '--remove-orphans', check=False)
                rollback_root = root/'rollbacks'
                if rollback_root.is_dir():
                    created_volumes.update('chatter-runtime-update-' + p.name for p in rollback_root.iterdir()
                                           if p.is_dir() and len(p.name) == 16
                                           and all(c in '0123456789abcdef' for c in p.name))
                for volume in created_volumes:
                    docker('volume', 'rm', '-f', volume, check=False)
                docker('network', 'rm', network, check=False)
