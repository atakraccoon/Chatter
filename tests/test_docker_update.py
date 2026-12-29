"""Optional real-Docker integration test for a guided gateway update and rollback."""
import importlib.util
import json
import os
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request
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
        api_container = project + '-fake-api'
        previous_source = Path(os.environ.get('CHATTER_PREVIOUS_GATEWAY_SOURCE', SOURCE))
        with tempfile.TemporaryDirectory(prefix='chatter-docker-update-') as temp:
            root = Path(temp)/'installed'
            root.mkdir()
            config = root/'compose.yaml'
            old_metadata = {'version': '0.3.0-dev.8', 'volume': old_volume,
                            'network': network, 'api': 'test-cloudtak-api'}
            created_volumes = {old_volume}
            docker('network', 'create', network)
            docker('volume', 'create', old_volume)
            try:
                with mock.patch.object(installer, 'INSTALL_ROOT', root), \
                     mock.patch.object(installer, 'PACKAGE_ROOT', SOURCE), \
                     mock.patch.object(installer, 'PROJECT', project), \
                     mock.patch('builtins.input', return_value='UPDATE'):
                    with mock.patch.object(installer, 'PACKAGE_ROOT', previous_source):
                        installer.copy_gateway_source(root/'source')
                    config.write_text(installer.compose_text(root/'source', network, old_volume))
                    (root/'install.json').write_text(json.dumps(old_metadata) + '\n')
                    prefix = installer.compose_prefix(config)
                    installer.run(prefix + ['up', '-d', '--build', '--wait', 'gateway'])
                    container = docker('compose', '-p', project, '-f', str(config), 'ps', '-q', 'gateway')
                    image = docker('inspect', '--format', '{{.Image}}', container)
                    docker('run', '--detach', '--name', api_container, '--network', network,
                           '--network-alias', 'api', '--label', f'com.docker.compose.project={project}-fixture',
                           '--label', 'com.docker.compose.service=fixture-api', '--entrypoint', 'node', image, '-e',
                           'require("http").createServer((q,r)=>{r.setHeader("content-type","application/json");'
                           'r.end(JSON.stringify({username:"fixture-admin",system_admin:true,tak_callsign:"TEST"}))})'
                           '.listen(5000,"0.0.0.0")')
                    sentinel = json.dumps({'meshRelayHost':'relay.example.org','meshRelayPort':5000,
                                           'meshRelayServerFingerprint':'ab'*32,'meshRelayEnrollUrl':'',
                                           'callsignMode':'cloudtak','callsignPrompt':'Callsign',
                                           'methods':{'native':True,'oidc':True,'guest':False},'guestEvents':[]})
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
                    # Exercise a real admin save through the updated gateway and
                    # a synthetic CloudTAK profile service on the Docker network.
                    def admin(method='GET', body=None):
                        req = urllib.request.Request('http://127.0.0.1:8782/chatter/mobile/admin/config',
                            data=json.dumps(body).encode() if body is not None else None, method=method,
                            headers={'Origin':'capacitor://localhost', 'Authorization':'Bearer synthetic-admin-token-12345',
                                     'Content-Type':'application/json'})
                        with urllib.request.urlopen(req, timeout=5) as response:
                            return json.load(response)
                    for attempt in range(50):
                        try:
                            settings = admin()
                            break
                        except (urllib.error.URLError, OSError):
                            if attempt == 49:
                                raise
                            time.sleep(0.1)
                    self.assertTrue(settings['methods']['oidc'])
                    self.assertEqual(settings['meshRelayEnrollUrl'], '')
                    settings['callsignPrompt'] = 'Radio name'
                    self.assertEqual(admin('PUT', settings)['status'], 'saved')
                    expected_after_save = json.loads(docker('exec', container, 'cat', '/data/chatter-config.json'))
                    self.assertTrue(expected_after_save['methods']['oidc'])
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
                    self.assertEqual(json.loads(docker('exec', container, 'cat', '/data/chatter-config.json')), expected_after_save)
            finally:
                docker('compose', '-p', project, '-f', str(config), 'down', '--remove-orphans', check=False)
                docker('rm', '-f', api_container, check=False)
                rollback_root = root/'rollbacks'
                if rollback_root.is_dir():
                    created_volumes.update('chatter-runtime-update-' + p.name for p in rollback_root.iterdir()
                                           if p.is_dir() and len(p.name) == 16
                                           and all(c in '0123456789abcdef' for c in p.name))
                for volume in created_volumes:
                    docker('volume', 'rm', '-f', volume, check=False)
                docker('network', 'rm', network, check=False)
