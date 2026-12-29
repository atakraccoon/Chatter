import importlib.util
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('codec_source', ROOT / 'scripts/package-upstream-codec-source.py')
codec_source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(codec_source)


def git(directory, *args):
    return subprocess.check_output(['git', '-C', str(directory), *args], stderr=subprocess.DEVNULL).decode().strip()


def init_repo(directory):
    directory.mkdir()
    subprocess.run(['git', 'init', '--quiet', str(directory)], check=True)
    git(directory, 'config', 'user.name', 'Test Fixture')
    git(directory, 'config', 'user.email', 'fixture@example.invalid')


class CodecSourceTests(unittest.TestCase):
    def test_verified_source_archives_and_mismatched_vendor_rejection(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            decoder, opus = root / 'decoder', root / 'opus'
            init_repo(opus)
            (opus / 'COPYING').write_text('synthetic license\n')
            git(opus, 'add', '.')
            git(opus, 'commit', '-m', 'fixture opus')
            opus_commit = git(opus, 'rev-parse', 'HEAD')

            init_repo(decoder)
            for name in ('Makefile', 'README.md', 'build.js', 'decoder-npm-install.sh',
                         'package.json', 'package-lock.json', '.gitmodules',
                         'src/common/common.js', 'src/opus-decoder/dist/opus-decoder.min.js'):
                file = decoder / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b'upstream decoder' if name.endswith('.min.js') else b'fixture\n')
            git(decoder, 'add', '.')
            git(decoder, 'update-index', '--add', '--cacheinfo', f'160000,{opus_commit},modules/opus')
            git(decoder, 'commit', '-m', 'fixture decoder')
            decoder_commit = git(decoder, 'rev-parse', 'HEAD')

            vendor = root / 'runtime/vendor/opus-decoder-0.7.12.min.js.txt'
            vendor.parent.mkdir(parents=True)
            vendor.write_bytes(b'upstream decoder\n')
            destination = root / 'runtime/dist'
            with mock.patch.object(codec_source, 'ROOT', root), \
                 mock.patch.object(codec_source, 'DEST', destination), \
                 mock.patch.object(codec_source, 'DECODER_COMMIT', decoder_commit), \
                 mock.patch.object(codec_source, 'OPUS_COMMIT', opus_commit), \
                 mock.patch('sys.argv', ['package', str(decoder), str(opus)]):
                codec_source.main()
                with tarfile.open(destination / 'libopus-ddbe483-upstream-source.tar.gz') as archive:
                    self.assertTrue(any(name.endswith('/COPYING') for name in archive.getnames()))
                with tarfile.open(destination / 'opus-decoder-0.7.12-upstream-source.tar.gz') as archive:
                    self.assertTrue(any(name.endswith('/src/common/common.js') for name in archive.getnames()))
                vendor.write_bytes(b'different decoder')
                with self.assertRaises(SystemExit):
                    codec_source.main()


if __name__ == '__main__':
    unittest.main()
