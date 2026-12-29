#!/usr/bin/env python3
"""Fresh-install the Chatter runtime gateway on an InfraTAK host.

Run this file from its packaged directory. Caddy is changed only after the
operator sees the exact proposed change and types an explicit confirmation.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

VERSION = '0.3.0-dev.7'
PROJECT = 'chatter-runtime-gateway'
INSTALL_ROOT = Path('/var/lib/cloudtak-chatter-runtime')
PACKAGE_ROOT = Path(__file__).resolve().parent
CADDYFILE = Path('/etc/caddy/Caddyfile')
SITES_ROOT = Path('/etc/caddy/sites.d')
HOST_PORT = 8782
RUNTIME_TAR = f'chatter-mobile-{VERSION}.tar.gz'
# Replaced by the package builder with the hash of the bundled runtime archive.
RUNTIME_HASH = 'UNPACKAGED'
REQUIRED_FILES = (
    'gateway/Dockerfile', 'gateway/package.json', 'gateway/package-lock.json',
    'gateway/mrs1.mjs', 'gateway/server.mjs', 'gateway/request-origin.mjs',
    'gateway/enroll-complete.js', 'gateway/mobile-enrollment.mjs', 'gateway/session-monitor.mjs',
    'public/chatter/ptt-audio-worklet.js', RUNTIME_TAR,
)
SNIPPET = '@chatterGateway path /chatter /chatter/*\nhandle @chatterGateway {\n    reverse_proxy 127.0.0.1:8782\n}\n'


class InstallError(Exception):
    pass


def run(args, *, capture=False, check=True):
    try:
        return subprocess.run(args, check=check, text=True,
                              stdout=subprocess.PIPE if capture else None,
                              stderr=subprocess.PIPE if capture else None)
    except FileNotFoundError as exc:
        raise InstallError(f'Required command not found: {args[0]}') from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or '').strip()
        raise InstallError(f'Command failed: {args[0]} (exit {exc.returncode}). {detail}') from exc


def verify_package(root):
    manifest_path = root / 'package-checksums.json'
    try:
        manifest = json.loads(manifest_path.read_text())
    except (OSError, ValueError) as exc:
        raise InstallError('Package checksum manifest is missing or invalid.') from exc
    for name in REQUIRED_FILES:
        path = root / name
        if not path.is_file() or path.is_symlink():
            raise InstallError(f'Package file missing or unsafe: {name}')
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != manifest.get(name):
            raise InstallError(f'Package file failed its checksum: {name}')
    if manifest.get(RUNTIME_TAR) != RUNTIME_HASH:
        raise InstallError('The bundled runtime plugin does not match this gateway release.')


def select_network(networks, project):
    candidates = [name for name, details in networks.items()
                  if 'api' in (details.get('Aliases') or [])]
    if not candidates:
        raise InstallError('No API network has the alias api. Inspect the CloudTAK API networks before continuing.')
    preferred = f'{project}_default'
    if preferred in candidates:
        return preferred
    if len(candidates) == 1:
        return candidates[0]
    raise InstallError('Multiple API networks found and no Compose default was identifiable: '
                       + ', '.join(sorted(candidates)) + '. No network was selected.')


def discover_api():
    # Select the InfraTAK CloudTAK project explicitly, not arbitrary api services.
    result = run(['docker', 'ps', '--filter', 'label=com.docker.compose.project=cloudtak',
                  '--filter', 'label=com.docker.compose.service=api', '--format', '{{.ID}}'], capture=True)
    ids = result.stdout.split()
    if len(ids) != 1:
        raise InstallError('Expected exactly one running api container in Docker Compose project cloudtak; '
                           f'found {len(ids)}. Check docker ps and your CloudTAK deployment.')
    container = json.loads(run(['docker', 'inspect', ids[0]], capture=True).stdout)[0]
    labels = container.get('Config', {}).get('Labels') or {}
    project = labels.get('com.docker.compose.project', '')
    networks = container['NetworkSettings']['Networks']
    matching = {name: details for name, details in networks.items()
                if 'api' in (details.get('Aliases') or [])}
    if not matching:
        raise InstallError('No API network has the alias api. Inspect the CloudTAK networks before continuing.')
    eligible = {}
    for name, details in matching.items():
        network = json.loads(run(['docker', 'network', 'inspect', name], capture=True).stdout)[0]
        if not network.get('Internal'):
            eligible[name] = details
    if not eligible:
        raise InstallError('All API networks are internal-only; the gateway may not reach MeshRelay. '
                           'Inspect Docker networking before proceeding.')
    name = select_network(eligible, project)
    return container.get('Name', '').lstrip('/'), name


def port_is_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(('127.0.0.1', port))
            return True
        except OSError:
            return False


def compose_text(source, network, volume):
    # JSON strings are also valid YAML scalars, preventing YAML injection.
    q = json.dumps
    return f'''services:
  gateway:
    build:
      context: {q(str(source))}
      dockerfile: gateway/Dockerfile
    restart: unless-stopped
    init: true
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      CHATTER_GATEWAY_PORT: "8782"
      CHATTER_DATA_DIR: /data
      CLOUDTAK_API_ORIGIN: "http://api:5000"
    volumes:
      - chatter_data:/data
    ports:
      - "127.0.0.1:8782:8782"
    networks:
      - cloudtak
    healthcheck:
      test:
        - CMD
        - node
        - -e
        - >-
          fetch('http://127.0.0.1:8782/healthz')
          .then(r=>process.exit(r.ok?0:1))
          .catch(()=>process.exit(1))
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s
volumes:
  chatter_data:
    name: {q(volume)}
networks:
  cloudtak:
    external: true
    name: {q(network)}
'''


def caddy_hostname(host):
    # DNS hostname only; disallow URL syntax, labels with '-' at their edges,
    # traversal, whitespace, wildcards and ports.
    if len(host) > 253 or '.' not in host:
        return False
    return all(re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?', label)
               for label in host.split('.'))


def caddy_change(host):
    """Try one opt-in new site include, rolling it back if validation fails."""
    if not caddy_hostname(host):
        raise InstallError('Enter only the CloudTAK hostname, such as map.example.org, without https:// or a path.')
    if not CADDYFILE.is_file() or not shutil.which('caddy') or not shutil.which('systemctl'):
        raise InstallError('An active host-managed systemd Caddy installation was not found; use the manual route shown.')
    if run(['systemctl', 'is-active', '--quiet', 'caddy'], check=False).returncode:
        raise InstallError('The Caddy service is not active; no Caddy file was changed.')
    site_dir = SITES_ROOT / host
    expected = f'import {site_dir}/*.caddy'
    if expected not in CADDYFILE.read_text():
        raise InstallError('The expected InfraTAK site import was not found in /etc/caddy/Caddyfile. '
                           'No Caddy file was changed; configure the displayed route through your proxy owner.')
    if site_dir.is_symlink():
        raise InstallError('The Caddy site directory is a symlink; refusing to modify it automatically.')
    destination = site_dir / '10-chatter-runtime.caddy'
    if site_dir.is_dir():
        for existing in site_dir.glob('*.caddy'):
            if existing.is_file() and '/chatter' in existing.read_text():
                raise InstallError(f'Existing Chatter route may be present in {existing}. '
                                   'Review it; no Caddy file was changed.')
    print('\nProposed new Caddy file:', destination)
    print(SNIPPET)
    print('This adds the route above, validates the full Caddy configuration, and reloads Caddy.')
    if input('Type ADD ROUTE to approve this change, or press Enter to skip: ').strip() != 'ADD ROUTE':
        print('Caddy was not changed. Configure the route manually if needed.')
        return False
    site_dir.mkdir(parents=True, mode=0o755, exist_ok=True)
    # Exclusive creation: never overwrite an existing site include.
    try:
        fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o644)
    except FileExistsError as exc:
        raise InstallError(f'{destination} already exists. No existing route was overwritten.') from exc
    written = os.fstat(fd)
    reload_attempted = False
    try:
        with os.fdopen(fd, 'w') as handle:
            handle.write(SNIPPET)
        os.chmod(destination, 0o644)
        validation = run(['caddy', 'validate', '--config', str(CADDYFILE)], check=False)
        if validation.returncode:
            raise InstallError('Caddy validation failed; Caddy was not reloaded.')
        reload_attempted = True
        reload_result = run(['systemctl', 'reload', 'caddy'], check=False)
        if reload_result.returncode:
            raise InstallError('Caddy reload failed.')
    except BaseException as exc:
        # Do not delete a file replaced by another process while validating.
        try:
            current = destination.lstat()
            if (current.st_dev, current.st_ino) != (written.st_dev, written.st_ino):
                raise InstallError(f'Caddy include changed concurrently; inspect {destination} manually.') from exc
            destination.unlink()
        except FileNotFoundError:
            pass
        if reload_attempted:
            rollback = run(['systemctl', 'reload', 'caddy'], check=False)
            if rollback.returncode:
                raise InstallError('Caddy route removed, but the original configuration reload failed; '
                                   'inspect Caddy immediately.') from exc
        if isinstance(exc, InstallError):
            raise InstallError(f'{exc} The newly created include was removed.') from exc
        if isinstance(exc, OSError):
            raise InstallError(f'Could not configure Caddy: {exc}. The new include was removed.') from exc
        raise
    print('Caddy route installed and reloaded.')
    return True


def main():
    if os.geteuid() != 0:
        raise InstallError('Run as root: sudo python3 install.py')
    print(f'Chatter runtime gateway installer {VERSION} (development build)')
    verify_package(PACKAGE_ROOT)
    run(['docker', 'info'], capture=True)
    run(['docker', 'compose', 'version'], capture=True)
    api, network = discover_api()
    print(f'CloudTAK API: {api}; selected Docker network: {network}')
    existing = run(['docker', 'ps', '-a', '--filter', f'label=com.docker.compose.project={PROJECT}',
                    '--format', '{{.ID}}'], capture=True).stdout.strip()
    if existing or INSTALL_ROOT.exists() or INSTALL_ROOT.is_symlink():
        raise InstallError(f'An installer project or {INSTALL_ROOT} already exists. '
                           'This fresh installer will not overwrite or migrate existing data.')
    if not port_is_free(HOST_PORT):
        raise InstallError(f'127.0.0.1:{HOST_PORT} is in use. Identify the listener before proceeding.')
    volume = 'chatter-runtime-fresh-' + secrets.token_hex(8)
    volumes = run(['docker', 'volume', 'ls', '--format', '{{.Name}}'], capture=True).stdout.splitlines()
    if volume in volumes:
        raise InstallError('The new data volume name already exists. Run the installer again.')
    print(f'New gateway directory: {INSTALL_ROOT}\nNew Docker volume: {volume}')
    print('CloudTAK and MeshRelay configuration are not modified.')
    if input('Start the gateway installation? [y/N]: ').strip().lower() not in ('y', 'yes'):
        print('Cancelled before making changes.')
        return
    INSTALL_ROOT.mkdir(mode=0o750)
    # Copy only files used to build, so the source package can subsequently be moved.
    for relative in REQUIRED_FILES:
        if relative == RUNTIME_TAR:
            continue
        destination = INSTALL_ROOT / 'source' / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PACKAGE_ROOT / relative, destination)
    config = INSTALL_ROOT / 'compose.yaml'
    config.write_text(compose_text(INSTALL_ROOT / 'source', network, volume))
    config.chmod(0o640)
    metadata = {'version': VERSION, 'volume': volume, 'network': network, 'api': api}
    (INSTALL_ROOT / 'install.json').write_text(json.dumps(metadata, indent=2) + '\n')
    prefix = ['docker', 'compose', '--project-name', PROJECT, '--file', str(config)]
    run(prefix + ['config', '--quiet'])
    run(prefix + ['up', '-d', '--build', '--wait'])
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{HOST_PORT}/healthz', timeout=5) as response:
            health = json.load(response)
        if health.get('status') != 'ready':
            raise InstallError('Gateway health check did not report ready.')
    except (OSError, ValueError) as exc:
        raise InstallError(f'Gateway health check failed: {exc}') from exc
    print('\nGateway started and local health check passed.')
    probe = run(prefix + ['exec', '-T', 'gateway', 'node', '-e',
        'fetch(process.env.CLOUDTAK_API_ORIGIN+"/api/profile",{signal:AbortSignal.timeout(5000)})'
        '.then(r=>{console.log("CloudTAK API HTTP status:",r.status);'
        'if(r.status===404 || r.status>=500)process.exit(1)})'
        '.catch(e=>{console.error(e.message);process.exit(1)})'], check=False)
    if probe.returncode:
        print('WARNING: The gateway did not reach the CloudTAK API. Resolve network access before testing sign-in.')
    else:
        print('An unauthenticated 401 or 403 can be expected; this does not prove sign-in works.')
    print('\nThe runtime plugin to upload is:', PACKAGE_ROOT / RUNTIME_TAR)
    print('To make /chatter available over HTTPS, the proxy owner must configure this route:\n')
    print(SNIPPET)
    if input('Configure the InfraTAK Caddy site now? [y/N]: ').strip().lower() in ('y', 'yes'):
        host = input('CloudTAK hostname (for example map.example.org): ').strip()
        try:
            caddy_change(host)
        except InstallError as exc:
            print(f'Caddy was not configured automatically: {exc}', file=sys.stderr)
    print('\nNext: upload the bundled plugin in CloudTAK Admin > Plugins, enable it on the client,')
    print('then configure the MeshRelay host, port, fingerprint and sign-in methods in Chatter.')
    print('Local health is not a test of authentication or audio. Keep this data volume for updates.')
    print(f'Gateway logs: sudo docker compose -p {PROJECT} -f {config} logs --tail=100')


if __name__ == '__main__':
    try:
        main()
    except (InstallError, OSError, json.JSONDecodeError, KeyboardInterrupt, EOFError) as exc:
        print(f'\nInstaller stopped: {exc}', file=sys.stderr)
        print('Existing CloudTAK and MeshRelay were not rebuilt or modified by this installer.', file=sys.stderr)
        print(f'If installation started, inspect {INSTALL_ROOT} and Docker logs before retrying.', file=sys.stderr)
        raise SystemExit(1)
