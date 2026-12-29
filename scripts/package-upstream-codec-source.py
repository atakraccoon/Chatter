#!/usr/bin/env python3
"""Archive the pinned upstream decoder and its libopus submodule source."""
import subprocess
import sys
from pathlib import Path

DECODER_COMMIT = '5db1ecd6c3725e568f5b669355f766fe82410c2d'
OPUS_COMMIT = 'ddbe48383984d56acd9e1ab6a090c54ca6b735a6'
ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'runtime/dist'


def git(directory, *args):
    return subprocess.check_output(['git', '-C', str(directory), *args])


def main():
    if len(sys.argv) != 3:
        raise SystemExit('Usage: package-upstream-codec-source.py DECODER_CHECKOUT OPUS_CHECKOUT')
    decoder, opus = (Path(arg).resolve(strict=True) for arg in sys.argv[1:])
    if git(decoder, 'rev-parse', 'HEAD').decode().strip() != DECODER_COMMIT:
        raise SystemExit('Unexpected decoder checkout; no source archive was built.')
    if git(opus, 'rev-parse', 'HEAD').decode().strip() != OPUS_COMMIT:
        raise SystemExit('Unexpected libopus checkout; no source archive was built.')
    if git(decoder, 'rev-parse', f'{DECODER_COMMIT}:modules/opus').decode().strip() != OPUS_COMMIT:
        raise SystemExit('Decoder submodule does not match the pinned libopus commit.')
    upstream = git(decoder, 'show', f'{DECODER_COMMIT}:src/opus-decoder/dist/opus-decoder.min.js')
    vendor = (ROOT / 'runtime/vendor/opus-decoder-0.7.12.min.js.txt').read_bytes()
    if vendor not in (upstream, upstream + b'\n'):
        raise SystemExit('Vendored decoder differs from the pinned upstream bundle.')
    DEST.mkdir(parents=True, exist_ok=True)
    outputs = [
        (decoder, DECODER_COMMIT, 'opus-decoder-0.7.12-upstream-source.tar.gz',
         ['Makefile', 'README.md', 'build.js', 'decoder-npm-install.sh', 'package.json',
          'package-lock.json', '.gitmodules', 'src/common', 'src/opus-decoder']),
        (opus, OPUS_COMMIT, 'libopus-ddbe483-upstream-source.tar.gz', []),
    ]
    for directory, commit, filename, paths in outputs:
        subprocess.run(['git', '-C', str(directory), 'archive', '--format=tar.gz',
                        f'--prefix={filename[:-7]}/', f'--output={DEST / filename}', commit, *paths], check=True)
        print(f'Created {DEST / filename}')


if __name__ == '__main__':
    main()
