import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ContainerInventoryTests(unittest.TestCase):
    def test_inventory_matches_the_pinned_gateway_base(self):
        directory = ROOT / 'licenses/container-base'
        inventory = json.loads((directory / 'alpine-packages.json').read_text())
        dockerfile = (ROOT / 'gateway/Dockerfile').read_text()
        image = re.search(r'^FROM\s+(\S+)', dockerfile, re.MULTILINE)
        self.assertIsNotNone(image)
        self.assertEqual(inventory['image'], image.group(1))
        for platform in ('linux/amd64', 'linux/arm64'):
            self.assertTrue(inventory['imageNodeVersions'][platform])
            packages = inventory['platforms'][platform]
            self.assertTrue(packages)
            for item in packages:
                self.assertTrue(item['name'] and item['version'] and item['license'])
                for license_id in re.split(r'\s+(?:AND|OR)\s+', item['license']):
                    self.assertTrue((directory / 'standard-license-texts' / (license_id + '.txt')).is_file(),
                                    f'missing standard license text: {license_id}')
        for name in ('node-LICENSE.txt', 'npm-LICENSE.txt'):
            self.assertTrue((directory / name).is_file())


if __name__ == '__main__':
    unittest.main()
