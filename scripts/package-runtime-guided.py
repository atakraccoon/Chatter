#!/usr/bin/env python3
"""Build a guided installer ZIP from the matching runtime bundle."""
import hashlib
import importlib.util
import json
import os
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
codec_sources = [
    root / 'runtime/dist/opus-decoder-0.7.12-upstream-source.tar.gz',
    root / 'runtime/dist/libopus-ddbe483-upstream-source.tar.gz',
]
present = [path.is_file() for path in codec_sources]
if any(present) and not all(present):
    raise SystemExit('Both upstream codec source archives are required when either is present.')
if not all(present) and os.environ.get('CHATTER_REQUIRE_DECODER_SOURCE') == '1':
    raise SystemExit('The upstream decoder source archives are required for this build.')
if not all(present):
    print('WARNING: upstream decoder source archives are missing; this package is for development only.')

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
    for name in ('LICENSE', 'COPYRIGHT', 'README.md', 'INSTALL.md', 'docs/Chatter-Quick-Start.pdf', 'docs/CODEC-PROVENANCE.md', 'ADMIN-GUIDE.md',
                 'USER-GUIDE.md', 'TROUBLESHOOTING.md', 'INFRATAK-CADDY.md', 'SECURITY.md',
                 'CHANGELOG.md', 'CODE_REVIEW.md', 'CONTRIBUTING.md', 'DEVELOPMENT.md', 'RELEASING.md',
                 'server/SESSION-CONTRACT.md',
                 'THIRD-PARTY-NOTICES.md', 'runtime/OPUS-NOTICES.md', 'runtime/package-lock.json'):
        dest = stage / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, dest)
    shutil.copytree(root / 'licenses', stage / 'licenses')
    shutil.copytree(root / 'runtime/vendor-src', stage / 'runtime/vendor-src')
    for path in codec_sources:
        if path.is_file():
            dest = stage / 'upstream-source' / path.name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)
    # Include the source used for the runtime bundle and the offline builder.
    # The repository's pinned upstream decoder sources are documented in the
    # notices; a release must also verify and supply the full upstream inputs.
    for name in ('lib', 'runtime'):
        shutil.copytree(root / name, stage / 'source' / name,
                        ignore=shutil.ignore_patterns('dist', 'node_modules', '__pycache__'))
    for name in ('scripts/build-runtime-offline.mjs', 'scripts/build-quickstart-pdf.py', 'scripts/verify-codec-wasm.mjs',
                 'package.json', 'LICENSE', 'COPYRIGHT', 'THIRD-PARTY-NOTICES.md'):
        dest = stage / 'source' / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, dest)
    (stage / 'README.txt').write_text(f'''CHATTER GUIDED RUNTIME INSTALLER - BETA {installer.VERSION}

Run on a working Ubuntu InfraTAK host with Docker Compose, CloudTAK, and MeshRelay:
    sudo python3 install.py

The installer prompts before it builds/starts a gateway. For a fresh install it
creates a new Docker volume and can configure the InfraTAK Caddy site after explicit
confirmation. For an existing guided install it can copy and verify the gateway data
into a new volume and retain the previous volume for rollback. After a fresh
install or update it can also offer a guest WebSocket route with separate approval.
Run install.py --guest-route-only to configure it later without a gateway update.
It refuses modified or unrecognized installations. An update briefly interrupts voice.
If an update is interrupted, rerun this installer and follow the recovery prompt.

The matching {installer.RUNTIME_TAR} is included in this folder; upload
it via CloudTAK Admin > Plugins, then enable it in the stock mobile app. Configure
MeshRelay in Chatter as a CloudTAK system administrator. Do not extract the tar.gz.

This is a beta, not a TAK Portal marketplace install. Fresh installation,
updates, and two-way mobile audio are still being tested on real deployments.
Organization sign-in is unavailable in this beta. Screen-off and Bluetooth PTT
are not promised. Keep the generated Docker volume and protect its contents.
Consult the matching project documentation before installation.
The source folder contains the runtime source and offline builder. When present,
upstream-source contains pinned decoder and libopus source snapshots. See
docs/CODEC-PROVENANCE.md for the matching WebAssembly rebuilds.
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
quickstart = root / 'runtime/dist/Chatter-Quick-Start.pdf'
shutil.copyfile(root / 'docs/Chatter-Quick-Start.pdf', quickstart)
checksums = root / 'runtime/dist' / 'SHA256SUMS'
checksums.write_text(''.join(
    f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
    for path in (output, plugin_archive, quickstart, *[path for path in codec_sources if path.is_file()])
))
print('Checksums:', checksums)
