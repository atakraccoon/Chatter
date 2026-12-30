"""Exercise the real guest route against a Caddy container when enabled."""
import http.client
import importlib.util
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('guided_guest', ROOT / 'scripts/install-runtime-guided.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


@unittest.skipUnless(os.environ.get('CHATTER_RUN_CADDY_INTEGRATION') == '1', 'requires Docker')
class CaddyGuestIntegrationTests(unittest.TestCase):
    def test_guest_upgrade_bypasses_login_but_dashboard_remains_protected(self):
        seen = []
        auth_seen = []
        class Relay(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append((self.path, dict(self.headers)))
                self.send_response(101)
                self.send_header('Connection', 'Upgrade')
                self.send_header('Upgrade', 'websocket')
                self.send_header('Sec-WebSocket-Accept', 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
                self.end_headers()
            def log_message(self, *args):
                pass

        class Auth(BaseHTTPRequestHandler):
            def do_GET(self):
                auth_seen.append(self.path)
                self.send_response(302)
                self.send_header('Location', 'https://auth.example.org/login')
                self.send_header('Content-Length', '0')
                self.end_headers()
            def log_message(self, *args):
                pass

        relay = ThreadingHTTPServer(('127.0.0.1', 8187), Relay)
        relay.daemon_threads = True
        threading.Thread(target=relay.serve_forever, daemon=True).start()
        auth = ThreadingHTTPServer(('127.0.0.1', 0), Auth)
        auth.daemon_threads = True
        threading.Thread(target=auth.serve_forever, daemon=True).start()
        with socket.socket() as reserve:
            reserve.bind(('127.0.0.1', 0))
            port = reserve.getsockname()[1]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            path.chmod(0o755)
            (path / 'guest.caddy').write_text(installer.GUEST_SNIPPET)
            (path / 'Caddyfile').write_text(
                f'http://127.0.0.1:{port} {{\n'
                '    import /etc/caddy/guest.caddy\n'
                '    route {\n'
                f'        forward_auth 127.0.0.1:{auth.server_port} {{\n'
                '            uri /outpost.goauthentik.io/auth/caddy\n'
                '        }\n'
                '        reverse_proxy 127.0.0.1:8187\n'
                '    }\n}\n')
            name = 'chatter-ci-guest-proxy'
            try:
                subprocess.run(['docker', 'run', '-d', '--name', name, '--network', 'host',
                    '-v', f'{path}:/etc/caddy:ro', 'caddy:2.10.2',
                    'caddy', 'run', '--config', '/etc/caddy/Caddyfile'], check=True)
                for _ in range(100):
                    try:
                        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=1)
                        conn.request('GET', '/')
                        response = conn.getresponse()
                        self.assertEqual(response.status, 302)
                        response.read()
                        conn.close()
                        break
                    except (ConnectionError, OSError):
                        time.sleep(0.2)
                else:
                    self.fail('Caddy did not start')
                conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                conn.request('GET', '/ws/guest', headers={
                    'Connection': 'Upgrade', 'Upgrade': 'websocket',
                    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
                    'Sec-WebSocket-Version': '13', 'X-Authentik-Foo': 'spoofed'})
                response = conn.getresponse()
                self.assertEqual(response.status, 101)
                conn.close()
                self.assertEqual(len(auth_seen), 1, 'guest upgrade must bypass the auth proxy')
                self.assertEqual(len(seen), 1)
                self.assertEqual(seen[0][0], '/ws/guest')
                self.assertFalse(any(k.lower().startswith('x-authentik-') for k in seen[0][1]))
                for method, target in [('GET', '/dashboard'), ('GET', '/ws/guest/other'),
                                       ('POST', '/ws/guest')]:
                    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
                    conn.request(method, target)
                    response = conn.getresponse()
                    self.assertEqual(response.status, 302, (method, target))
                    response.read()
                    conn.close()
            finally:
                subprocess.run(['docker', 'rm', '-f', name], check=False)
                relay.shutdown()
                relay.server_close()
                auth.shutdown()
                auth.server_close()


if __name__ == '__main__':
    unittest.main()
