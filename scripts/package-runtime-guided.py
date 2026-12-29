#!/usr/bin/env python3
"""Build a guided installer ZIP from the matching runtime bundle."""
import hashlib
import importlib.util
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('installer', root / 'scripts/install-runtime-guided.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)
runtime_package = json.loads((root / 'runtime/package.json').read_text())
if runtime_package['version'] != installer.VERSION:
    raise SystemExit('Installer and runtime package versions do not match.')
archive_name = f'chatter-guided-{installer.VERSION}'
output = root / 'runtime/dist' / (archive_name + '.zip')

with tempfile.TemporaryDirectory(prefix='chatter-package-') as temp:
    stage = Path(temp) / archive_name
    stage.mkdir()
    hashes = {}
    for name in installer.REQUIRED_FILES:
        source = root / 'runtime/dist' / name if name == installer.RUNTIME_TAR else root / name
        dest = stage / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = source.read_bytes()
        dest.write_bytes(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
    installer.RUNTIME_HASH = hashes[installer.RUNTIME_TAR]
    installer_source = (root / 'scripts/install-runtime-guided.py').read_text()
    marker = "RUNTIME_HASH = 'UNPACKAGED'"
    if installer_source.count(marker) != 1:
        raise SystemExit('Installer runtime hash marker is missing or ambiguous.')
    (stage / 'install.py').write_text(installer_source.replace(
        marker, f'RUNTIME_HASH = {installer.RUNTIME_HASH!r}', 1
    ))
    (stage / 'package-checksums.json').write_text(json.dumps(hashes, indent=2) + '\n')
    for name in ('LICENSE', 'COPYRIGHT', 'INSTALL.md', 'THIRD-PARTY-NOTICES.md', 'runtime/OPUS-NOTICES.md',
                 'licenses/ws-MIT.txt', 'licenses/cloudtak-sample-MIT.txt',
                 'licenses/simple-yenc-MIT.txt', 'licenses/puff-upstream.h',
                 'licenses/web-worker-Apache-2.0.txt',
                 'licenses/opus-decoder-upstream-package-lock.json'):
        dest = stage / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, dest)
    # Include the source used for the runtime bundle and the offline builder.
    # The repository's pinned upstream decoder sources are documented in the
    # notices; a release must also verify and supply the full upstream inputs.
    for name in ('lib', 'runtime'):
        shutil.copytree(root / name, stage / 'source' / name,
                        ignore=shutil.ignore_patterns('dist', 'node_modules', '__pycache__'))
    for name in ('scripts/build-runtime-offline.mjs', 'package.json', 'LICENSE', 'COPYRIGHT', 'THIRD-PARTY-NOTICES.md'):
        dest = stage / 'source' / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, dest)
    (stage / 'README.txt').write_text(f'''CHATTER GUIDED RUNTIME INSTALLER - DEVELOPMENT BUILD {installer.VERSION}

Run on a working Ubuntu InfraTAK host with Docker Compose, CloudTAK, and MeshRelay:
    sudo python3 install.py

The installer prompts before it builds/starts a gateway. It creates a new Docker
volume, checks local health, and can configure the InfraTAK Caddy site only after
showing the proposed route and receiving explicit confirmation. Existing installs,
ports, and Caddy Chatter routes are never overwritten. If it stops after creating
files, inspect the reported path and Docker logs before retrying.

The matching {installer.RUNTIME_TAR} is included in this folder; upload
it via CloudTAK Admin > Plugins, then enable it in the stock mobile app. Configure
MeshRelay in Chatter as a CloudTAK system administrator. Do not extract the tar.gz.

This is an unverified development candidate, not a TAK Portal marketplace install.
Organization sign-in is unavailable in this beta. Screen-off and Bluetooth PTT
are not promised. Keep the generated Docker volume and protect its contents.
Consult the matching project documentation before installation.
The source folder contains the runtime source and offline builder. See the
third-party notices for the separately published Opus decoder source.
''')
    installer.verify_package(stage)
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for path in sorted(stage.rglob('*')):
            if path.is_file():
                z.write(path, path.relative_to(stage.parent))
print(output)
print('SHA-256:', hashlib.sha256(output.read_bytes()).hexdigest())
plugin_archive = root / 'runtime/dist' / installer.RUNTIME_TAR
checksums = root / 'runtime/dist' / 'SHA256SUMS'
checksums.write_text(''.join(
    f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
    for path in (output, plugin_archive)
))
print('Checksums:', checksums)
