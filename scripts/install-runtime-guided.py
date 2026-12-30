#!/usr/bin/env python3
"""Install or update the Chatter runtime gateway on an InfraTAK host.

Run this file from its packaged directory. Caddy is changed only after the
operator sees the exact proposed change and types an explicit confirmation.
"""
from __future__ import annotations

import hashlib
import fcntl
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
from contextlib import contextmanager

VERSION = '0.3.0-beta.3'
PROJECT = 'chatter-runtime-gateway'
INSTALL_ROOT = Path('/var/lib/cloudtak-chatter-runtime')
PACKAGE_ROOT = Path(__file__).resolve().parent
CADDYFILE = Path('/etc/caddy/Caddyfile')
SITES_ROOT = Path('/etc/caddy/sites.d')
HOST_PORT = 8782
LOCK_PATH = Path('/run/lock/chatter-runtime-gateway.lock')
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
GUEST_SNIPPET = ('@chatterGuestWebsocket {\n    method GET\n    path /ws/guest\n}\n\n'
                 'handle @chatterGuestWebsocket {\n    request_header -X-Authentik-*\n'
                 '    reverse_proxy 127.0.0.1:8187\n}\n')


class InstallError(Exception):
    pass


@contextmanager
def installer_lock():
    """Prevent concurrent installs or updates from changing the same gateway."""
    try:
        fd = os.open(LOCK_PATH, os.O_RDWR | os.O_CREAT | getattr(os, 'O_NOFOLLOW', 0), 0o600)
    except OSError as exc:
        raise InstallError('Could not open the gateway installer lock safely.') from exc
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise InstallError('Another Chatter installer is already running; wait for it to finish.') from exc
        yield
    finally:
        os.close(fd)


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


def compose_text(source, network, volume, image=None):
    # JSON strings are also valid YAML scalars, preventing YAML injection.
    q = json.dumps
    image_line = f'    image: {q(image)}\n' if image else ''
    return f'''services:
  gateway:
{image_line}    build:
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


def caddy_guest_change(host):
    """Add the narrow guest WebSocket bypass to a recognized InfraTAK site."""
    if not caddy_hostname(host):
        raise InstallError('Enter the MeshRelay hostname only, for example meshrelay.example.org.')
    if not CADDYFILE.is_file() or not shutil.which('caddy') or not shutil.which('systemctl'):
        raise InstallError('A host-managed systemd Caddy installation was not found.')
    if run(['systemctl', 'is-active', '--quiet', 'caddy'], check=False).returncode:
        raise InstallError('Caddy is not active; no file was changed.')
    if run(['systemctl', 'is-active', '--quiet', 'ptt-server.service'], check=False).returncode:
        raise InstallError('The InfraTAK MeshRelay service is not active; no file was changed.')
    site_dir = SITES_ROOT / host
    if SITES_ROOT.is_symlink() or site_dir.is_symlink():
        raise InstallError('The Caddy site path is a symlink; no file was changed.')
    text = CADDYFILE.read_text()
    # Only modify a recognizable generated InfraTAK site, never a similarly
    # named import in some other site's configuration.
    lines = text.splitlines()
    starts = [i for i, line in enumerate(lines) if line == f'{host} {{']
    if len(starts) != 1:
        raise InstallError('Could not identify exactly one generated MeshRelay site; no file was changed.')
    end = next((i for i in range(starts[0] + 1, len(lines)) if lines[i] == '}'), None)
    if end is None:
        raise InstallError('Could not identify the end of the MeshRelay site; no file was changed.')
    site = '\n'.join(lines[starts[0]:end + 1])
    expected = f'import {site_dir}/*.caddy'
    if (site.count(expected) != 1 or 'reverse_proxy 127.0.0.1:8187' not in site
            or 'forward_auth 127.0.0.1:9090' not in site or '\n    route {' not in site):
        raise InstallError('This MeshRelay site does not match the supported InfraTAK layout. '
                           'Ask the proxy administrator to review INFRATAK-CADDY.md; no file was changed.')
    if '/ws/guest' in site or '@chatterGuestWebsocket' in site:
        raise InstallError('The generated site already mentions the guest route; review it before changing Caddy.')
    destination = site_dir / '20-chatter-guest-ws.caddy'
    if site_dir.is_dir():
        for existing in site_dir.glob('*.caddy'):
            if existing.is_symlink():
                raise InstallError(f'A Caddy include is a symlink: {existing}; review it before proceeding.')
            if existing.is_file():
                content = existing.read_text()
                if existing == destination and content == GUEST_SNIPPET:
                    print('The Chatter guest route is already installed. Test a guest connection to verify it.')
                    return True
                if '/ws/guest' in content or '@chatterGuestWebsocket' in content:
                    raise InstallError(f'A guest WebSocket route may already exist in {existing}. '
                                       'Review it; no Caddy file was changed.')
    print('\nProposed new Caddy file:', destination)
    print(GUEST_SNIPPET)
    print('This permits unauthenticated GET requests only to /ws/guest; MeshRelay must still validate')
    print('the guest invitation. The MeshRelay dashboard remains protected by the existing sign-in.')
    print('Caddy will be validated and reloaded; no existing file will be overwritten.')
    if input('Type ADD GUEST ROUTE to approve, or press Enter to skip: ').strip() != 'ADD GUEST ROUTE':
        print('Guest route skipped. Guest events may require a proxy change before they work.')
        return False
    site_dir.mkdir(parents=True, mode=0o755, exist_ok=True)
    try:
        fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o644)
    except FileExistsError as exc:
        raise InstallError(f'{destination} already exists; it was not overwritten.') from exc
    written = os.fstat(fd)
    reload_attempted = False
    try:
        with os.fdopen(fd, 'w') as handle:
            handle.write(GUEST_SNIPPET)
        os.chmod(destination, 0o644)
        if run(['caddy', 'validate', '--config', str(CADDYFILE)], check=False).returncode:
            raise InstallError('Caddy validation failed; Caddy was not reloaded.')
        reload_attempted = True
        if run(['systemctl', 'reload', 'caddy'], check=False).returncode:
            raise InstallError('Caddy reload failed.')
    except BaseException as exc:
        try:
            current = destination.lstat()
            if (current.st_dev, current.st_ino) != (written.st_dev, written.st_ino):
                raise InstallError(f'Caddy include changed concurrently; inspect {destination} manually.') from exc
            destination.unlink()
        except FileNotFoundError:
            pass
        if reload_attempted and run(['systemctl', 'reload', 'caddy'], check=False).returncode:
            raise InstallError('Guest route removed, but the original configuration reload failed; '
                               'inspect Caddy immediately.') from exc
        if isinstance(exc, (InstallError, OSError)):
            raise InstallError(f'{exc} The newly created guest include was removed.') from exc
        raise
    print('Guest WebSocket route installed and Caddy reloaded. Test guest audio end to end.')
    return True


def offer_guest_route():
    print('\nGuest events may need an InfraTAK Caddy route so the gateway can reach MeshRelay.')
    if input('Configure or check the guest WebSocket route now? [y/N]: ').strip().lower() not in ('y', 'yes'):
        print('Skipped. You can run the installer later with --guest-route-only.')
        return
    host = input('MeshRelay hostname used in guest links (for example meshrelay.example.org): ').strip()
    try:
        caddy_guest_change(host)
    except InstallError as exc:
        print(f'Guest route was not configured automatically: {exc}', file=sys.stderr)
        print('See INFRATAK-CADDY.md and TROUBLESHOOTING.md before changing the proxy.')


def atomic_write(path, data, mode=0o600):
    """Replace a managed file without leaving a partially written file."""
    temp = path.with_name(f'.{path.name}.{secrets.token_hex(8)}.tmp')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), mode)
    try:
        with os.fdopen(fd, 'w') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    finally:
        if temp.exists():
            temp.unlink()


def valid_docker_name(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}', value) is not None


def managed_installation(metadata_text, compose):
    """Validate the supported guided layout before touching an existing install."""
    try:
        metadata = json.loads(metadata_text)
    except (ValueError, TypeError) as exc:
        raise InstallError('Existing installation metadata is invalid; no update was made.') from exc
    if not isinstance(metadata, dict):
        raise InstallError('Existing installation metadata is invalid; no update was made.')
    for key in ('version', 'volume', 'network', 'api'):
        if not isinstance(metadata.get(key), str) or not metadata[key]:
            raise InstallError(f'Existing installation metadata is missing {key}; no update was made.')
    if not valid_docker_name(metadata['volume']) or not valid_docker_name(metadata['network']):
        raise InstallError('Existing Docker volume or network name is invalid; no update was made.')
    root = INSTALL_ROOT.resolve()
    source = Path(metadata.get('source', str(INSTALL_ROOT / 'source')))
    if not source.is_absolute():
        raise InstallError('Existing build source path is not absolute; no update was made.')
    try:
        relative = source.relative_to(INSTALL_ROOT)
    except ValueError as exc:
        raise InstallError('Existing build source is outside the managed directory; no update was made.') from exc
    parts = relative.parts
    if not (parts == ('source',) or (len(parts) == 3 and parts[0] == 'releases'
                                    and valid_docker_name(parts[1]) and parts[2] == 'source')):
        raise InstallError('Existing build source layout is not supported; no update was made.')
    current = INSTALL_ROOT
    for part in parts:
        current /= part
        if current.is_symlink():
            raise InstallError('Existing build source contains a symlink; no update was made.')
    if source.resolve() != root.joinpath(*parts) or not source.is_dir():
        raise InstallError('Existing build source is missing or unsafe; no update was made.')
    image = metadata.get('image')
    if image is not None and (not isinstance(image, str)
                              or not re.fullmatch(r'chatter-runtime-gateway:[a-z0-9][a-z0-9_.-]{0,127}', image)):
        raise InstallError('Existing gateway image name is not managed by this installer.')
    if compose != compose_text(source, metadata['network'], metadata['volume'], image):
        raise InstallError('The existing Compose file differs from the guided installer layout; '
                           'no custom changes were overwritten. Review it before updating.')
    metadata['source'] = str(source)
    return metadata


def read_managed_installation():
    if not INSTALL_ROOT.is_dir() or INSTALL_ROOT.is_symlink():
        raise InstallError('The existing Chatter directory is missing or is a symlink; no update was made.')
    config = INSTALL_ROOT / 'compose.yaml'
    info = INSTALL_ROOT / 'install.json'
    if any(p.is_symlink() or not p.is_file() for p in (config, info)):
        raise InstallError('The existing Chatter Compose file or metadata is missing or unsafe.')
    return managed_installation(info.read_text(), config.read_text())


def inspect_managed_gateway(metadata):
    result = run(['docker', 'ps', '-a', '--filter', f'label=com.docker.compose.project={PROJECT}',
                  '--filter', 'label=com.docker.compose.service=gateway', '--format', '{{.ID}}'], capture=True)
    ids = result.stdout.split()
    if len(ids) != 1:
        raise InstallError('Expected one existing guided Chatter gateway container; no update was made.')
    container = json.loads(run(['docker', 'inspect', ids[0]], capture=True).stdout)[0]
    mounts = [m for m in container.get('Mounts', []) if m.get('Destination') == '/data']
    if len(mounts) != 1 or mounts[0].get('Type') != 'volume' or mounts[0].get('Name') != metadata['volume']:
        raise InstallError('The running gateway data volume differs from its installation metadata.')
    if not container.get('State', {}).get('Running'):
        raise InstallError('The existing gateway is not running; inspect it before updating.')
    if metadata['network'] not in container.get('NetworkSettings', {}).get('Networks', {}):
        raise InstallError('The running gateway is not attached to its recorded CloudTAK network.')
    volume_users = run(['docker', 'ps', '--filter', f'volume={metadata["volume"]}',
                        '--format', '{{.ID}}'], capture=True).stdout.split()
    if set(volume_users) != set(ids):
        raise InstallError('Another running container may be using the gateway data volume; '
                           'stop shared users before updating.')
    image = container.get('Image', '')
    if not re.fullmatch(r'sha256:[0-9a-f]{64}', image):
        raise InstallError('Could not identify the existing gateway image safely.')
    return image


def compose_prefix(config):
    return ['docker', 'compose', '--project-name', PROJECT, '--file', str(config)]


def check_local_health():
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{HOST_PORT}/healthz', timeout=5) as response:
            health = json.load(response)
        if health.get('status') != 'ready':
            raise InstallError('Gateway health check did not report ready.')
    except (OSError, ValueError) as exc:
        raise InstallError(f'Gateway health check failed: {exc}') from exc


def copy_gateway_source(destination):
    for relative in REQUIRED_FILES:
        if relative == RUNTIME_TAR:
            continue
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PACKAGE_ROOT / relative, target)


COPY_VERIFY_JS = r'''const fs=require('fs'),crypto=require('crypto'),path=require('path');
function hash(p){let f=fs.openSync(p,'r'),h=crypto.createHash('sha256'),b=Buffer.alloc(65536),n;
try{while((n=fs.readSync(f,b,0,b.length,null))>0)h.update(b.subarray(0,n));return h.digest('hex')}finally{fs.closeSync(f)}}
function check(a,b){let x=fs.lstatSync(a),y=fs.lstatSync(b);
if((x.mode&4095)!==(y.mode&4095)||x.uid!==y.uid||x.gid!==y.gid)throw Error('metadata mismatch');
if(x.isSymbolicLink()){if(!y.isSymbolicLink()||fs.readlinkSync(a)!==fs.readlinkSync(b))throw Error('link mismatch');return}
if(x.isDirectory()){if(!y.isDirectory())throw Error('directory mismatch');let aa=fs.readdirSync(a).sort(),bb=fs.readdirSync(b).sort();
if(JSON.stringify(aa)!==JSON.stringify(bb))throw Error('entry mismatch');for(let n of aa)check(path.join(a,n),path.join(b,n));return}
if(!x.isFile()||!y.isFile()||x.size!==y.size||hash(a)!==hash(b))throw Error('file mismatch')}
try{check('/previous','/updated')}catch(e){console.error('Gateway data copy verification failed');process.exit(1)}'''


def copy_and_verify_volume(previous_volume, updated_volume, previous_image):
    """Copy a stopped gateway's volume, retaining the untouched original for rollback."""
    common = ['docker', 'run', '--rm', '--network', 'none', '--read-only', '--user', '0:0',
              '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE',
              '--cap-add', 'FOWNER', '--security-opt', 'no-new-privileges:true']
    old_mount = f'type=volume,source={previous_volume},target=/previous,readonly'
    new_mount = f'type=volume,source={updated_volume},target=/updated'
    run(common + ['--mount', old_mount, '--mount', new_mount, '--entrypoint', 'sh',
                  previous_image, '-c', 'cp -a /previous/. /updated/'])
    run(common + ['--mount', old_mount, '--mount', new_mount + ',readonly', '--entrypoint', 'node',
                  previous_image, '-e', COPY_VERIFY_JS])


def rollback_update(snapshot, journal_path):
    """Restore the previous service and metadata without deleting either data volume."""
    previous_config = snapshot / 'compose.yaml'
    previous_info = snapshot / 'install.json'
    if any(p.is_symlink() or not p.is_file() for p in (previous_config, previous_info)):
        raise InstallError('The update recovery snapshot is missing or unsafe; inspect it manually.')
    config_text, info_text = previous_config.read_text(), previous_info.read_text()
    managed_installation(info_text, config_text)
    atomic_write(INSTALL_ROOT / 'compose.yaml', config_text, 0o640)
    atomic_write(INSTALL_ROOT / 'install.json', info_text, 0o600)
    run(compose_prefix(INSTALL_ROOT / 'compose.yaml') + ['up', '-d', '--no-build', '--no-deps', '--wait', 'gateway'])
    check_local_health()
    journal_path.unlink()


def recover_interrupted_update():
    journal_path = INSTALL_ROOT / 'update-in-progress.json'
    if not journal_path.exists() and not journal_path.is_symlink():
        return False
    if journal_path.is_symlink() or not journal_path.is_file():
        raise InstallError('The update recovery record is unsafe; inspect it manually.')
    try:
        journal = json.loads(journal_path.read_text())
        token = journal['id']
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise InstallError('The update recovery record is invalid; inspect it manually.') from exc
    if not isinstance(token, str) or not re.fullmatch(r'[0-9a-f]{16}', token):
        raise InstallError('The update recovery record has an invalid identifier.')
    snapshot = INSTALL_ROOT / 'rollbacks' / token
    if snapshot.is_symlink() or snapshot.parent.is_symlink() or not snapshot.is_dir():
        raise InstallError('The previous gateway recovery snapshot is missing or unsafe.')
    print('\nA previous gateway update did not finish. The prior and replacement data volumes were retained.')
    print('Restoring the prior gateway uses its data from before that update; the replacement volume is kept.')
    if input('Type RESTORE to start the previous gateway, or press Enter to stop: ').strip() != 'RESTORE':
        raise InstallError('Recovery was not approved; no new update was started.')
    rollback_update(snapshot, journal_path)
    print('The previous gateway was restored. Review its state before starting another update.')
    return True


def update_managed_installation(metadata, api, network):
    if metadata['version'] == VERSION:
        print(f'The gateway is already marked as version {VERSION}; no update was made.')
        return True
    if network != metadata['network']:
        raise InstallError('The selected CloudTAK network differs from the installed gateway network; '
                           'review networking before updating.')
    previous_image = inspect_managed_gateway(metadata)
    print(f"\nUpdate the gateway from {metadata['version']} to {VERSION}.")
    print('Voice will be interrupted briefly. The existing gateway data is copied and verified;')
    print('the original Docker volume is retained as a point-in-time rollback. Caddy is not changed.')
    print('Afterward, replace the CloudTAK plugin with the matching archive.')
    if input('Type UPDATE to continue, or press Enter to cancel: ').strip() != 'UPDATE':
        print('Cancelled before making changes.')
        return False
    token = secrets.token_hex(8)
    volume = 'chatter-runtime-update-' + token
    image = f'chatter-runtime-gateway:{VERSION.lower()}-{token}'
    if not re.fullmatch(r'chatter-runtime-gateway:[a-z0-9][a-z0-9_.-]{0,127}', image):
        raise InstallError('The release version cannot be used as a Docker image tag.')
    volumes = run(['docker', 'volume', 'ls', '--format', '{{.Name}}'], capture=True).stdout.splitlines()
    if volume in volumes:
        raise InstallError('The new data volume name already exists. Run the installer again.')
    release = INSTALL_ROOT / 'releases' / f'{VERSION}-{token}'
    snapshot = INSTALL_ROOT / 'rollbacks' / token
    journal_path = INSTALL_ROOT / 'update-in-progress.json'
    for parent in (release.parent, snapshot.parent):
        if parent.is_symlink():
            raise InstallError('The managed update directory is a symlink; no update was made.')
        parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    release.mkdir(mode=0o700)
    snapshot.mkdir(mode=0o700)
    previous_config = (INSTALL_ROOT / 'compose.yaml').read_text()
    previous_info = (INSTALL_ROOT / 'install.json').read_text()
    atomic_write(snapshot / 'compose.yaml', previous_config, 0o600)
    atomic_write(snapshot / 'install.json', previous_info, 0o600)
    new_source = release / 'source'
    copy_gateway_source(new_source)
    staged_config = release / 'compose.yaml'
    new_config = compose_text(new_source, network, volume, image)
    atomic_write(staged_config, new_config, 0o600)
    new_info = {'version': VERSION, 'volume': volume, 'network': network, 'api': api,
                'source': str(new_source), 'image': image,
                'previous_version': metadata['version'], 'previous_volume': metadata['volume'],
                'rollback_id': token}
    journal = {'id': token, 'previous_volume': metadata['volume'], 'updated_volume': volume,
               'previous_version': metadata['version'], 'updated_version': VERSION}
    atomic_write(journal_path, json.dumps(journal, indent=2) + '\n', 0o600)
    old_stopped = False
    try:
        run(['docker', 'volume', 'create', volume], capture=True)
        run(compose_prefix(staged_config) + ['config', '--quiet'])
        run(compose_prefix(staged_config) + ['build', 'gateway'])
        # Set before stopping: an interrupted or partially failed stop still needs recovery.
        old_stopped = True
        run(compose_prefix(INSTALL_ROOT / 'compose.yaml') + ['stop', 'gateway'])
        volume_users = run(['docker', 'ps', '--filter', f'volume={metadata["volume"]}',
                            '--format', '{{.ID}}'], capture=True).stdout.split()
        if volume_users:
            raise InstallError('Another running container is using the gateway data volume.')
        copy_and_verify_volume(metadata['volume'], volume, previous_image)
        run(compose_prefix(staged_config) + ['up', '-d', '--no-build', '--no-deps', '--wait', 'gateway'])
        check_local_health()
        atomic_write(INSTALL_ROOT / 'compose.yaml', new_config, 0o640)
        atomic_write(INSTALL_ROOT / 'install.json', json.dumps(new_info, indent=2) + '\n', 0o600)
        journal_path.unlink()
    except (InstallError, OSError, KeyboardInterrupt, EOFError) as exc:
        if old_stopped:
            try:
                rollback_update(snapshot, journal_path)
            except (InstallError, OSError) as rollback_error:
                raise InstallError('The update failed and automatic recovery did not complete. '
                                   f'Both data volumes are retained; rerun this installer for recovery. {rollback_error}') from exc
            raise InstallError(f'The update failed; the previous gateway was restored. '
                               f'Both data volumes were retained. {exc}') from exc
        if journal_path.exists():
            journal_path.unlink()
        raise InstallError(f'The update stopped before interrupting the previous gateway. '
                           f'The original volume was not changed. {exc}') from exc
    print(f'\nGateway {VERSION} started and its copied data passed verification.')
    print(f'Current data volume: {volume}; retained prior volume: {metadata["volume"]}')
    print(f'Recovery snapshot: {snapshot}')
    print(f'Upload the matching plugin: {PACKAGE_ROOT / RUNTIME_TAR}')
    print('A local health check does not prove sign-in or two-way audio; test both after updating.')
    return True


def run_installer():
    print(f'Chatter runtime gateway installer {VERSION} (beta)')
    verify_package(PACKAGE_ROOT)
    run(['docker', 'info'], capture=True)
    run(['docker', 'compose', 'version'], capture=True)
    if INSTALL_ROOT.exists() or INSTALL_ROOT.is_symlink():
        if not INSTALL_ROOT.is_dir() or INSTALL_ROOT.is_symlink():
            raise InstallError('The existing Chatter installation directory is unsafe; no update was made.')
        if recover_interrupted_update():
            return
    api, network = discover_api()
    print(f'CloudTAK API: {api}; selected Docker network: {network}')
    existing = run(['docker', 'ps', '-a', '--filter', f'label=com.docker.compose.project={PROJECT}',
                    '--format', '{{.ID}}'], capture=True).stdout.strip()
    if INSTALL_ROOT.exists():
        metadata = read_managed_installation()
        if update_managed_installation(metadata, api, network):
            offer_guest_route()
        return
    if existing:
        raise InstallError(f'An existing {PROJECT} project was found without {INSTALL_ROOT}; '
                           'inspect it before installing. No gateway was changed.')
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
    copy_gateway_source(INSTALL_ROOT / 'source')
    config = INSTALL_ROOT / 'compose.yaml'
    config.write_text(compose_text(INSTALL_ROOT / 'source', network, volume))
    config.chmod(0o640)
    metadata = {'version': VERSION, 'volume': volume, 'network': network, 'api': api}
    (INSTALL_ROOT / 'install.json').write_text(json.dumps(metadata, indent=2) + '\n')
    prefix = compose_prefix(config)
    run(prefix + ['config', '--quiet'])
    run(prefix + ['up', '-d', '--build', '--wait'])
    check_local_health()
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
    offer_guest_route()
    print('\nNext: upload the bundled plugin in CloudTAK Admin > Plugins, enable it on the client,')
    print('then configure the MeshRelay host, port, fingerprint and sign-in methods in Chatter.')
    print('Local health is not a test of authentication or audio. Keep this data volume for updates.')
    print(f'Gateway logs: sudo docker compose -p {PROJECT} -f {config} logs --tail=100')


def main(args=()):
    if os.geteuid() != 0:
        raise InstallError('Run as root: sudo python3 install.py')
    if list(args) not in ([], ['--guest-route-only']):
        raise InstallError('Usage: sudo python3 install.py [--guest-route-only]')
    with installer_lock():
        if args:
            verify_package(PACKAGE_ROOT)
            offer_guest_route()
        else:
            run_installer()


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except (InstallError, OSError, json.JSONDecodeError, KeyboardInterrupt, EOFError) as exc:
        print(f'\nInstaller stopped: {exc}', file=sys.stderr)
        print('Existing CloudTAK and MeshRelay were not rebuilt or modified by this installer.', file=sys.stderr)
        print(f'If installation started, inspect {INSTALL_ROOT} and Docker logs before retrying.', file=sys.stderr)
        raise SystemExit(1)
