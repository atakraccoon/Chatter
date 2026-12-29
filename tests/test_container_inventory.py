import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ContainerInventoryTests(unittest.TestCase):
    def test_inventory_matches_the_pinned_gateway_base(self):
        directory = ROOT / 'licenses/container-base'
        inventory = json.loads((directory / 'alpine-packages.json').read_text())
        runtime = json.loads((directory / 'runtime-package-metadata.json').read_text())
        dockerfile = (ROOT / 'gateway/Dockerfile').read_text()
        image = re.search(r'^FROM\s+(\S+)', dockerfile, re.MULTILINE)
        self.assertIsNotNone(image)
        self.assertEqual(inventory['image'], image.group(1))
        for name, version in inventory['runtimePackageOverrides'].items():
            self.assertIn(f'{name}={version}', dockerfile)
        for platform in ('linux/amd64', 'linux/arm64'):
            self.assertTrue(inventory['imageNodeVersions'][platform])
            packages = inventory['platforms'][platform]
            self.assertTrue(packages)
            actual = {item['name']: item for item in runtime[platform.split('/')[1]]['packages']}
            self.assertEqual(set(actual), {item['name'] for item in packages})
            for item in packages:
                self.assertTrue(item['name'] and item['version'] and item['license'])
                runtime_item = actual[item['name']]
                self.assertEqual(runtime_item['version'], inventory['runtimePackageOverrides'].get(item['name'], item['version']))
                self.assertEqual(runtime_item['license'], item['license'])
                self.assertTrue(runtime_item['sourceRecipe'].startswith('https://gitlab.alpinelinux.org/alpine/aports/-/tree/'))
                for license_id in re.split(r'\s+(?:AND|OR)\s+', item['license']):
                    self.assertTrue((directory / 'standard-license-texts' / (license_id + '.txt')).is_file(),
                                    f'missing standard license text: {license_id}')
        for name in ('node-LICENSE.txt', 'npm-LICENSE.txt'):
            self.assertTrue((directory / name).is_file())


if __name__ == '__main__':
    unittest.main()
