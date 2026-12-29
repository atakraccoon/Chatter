import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const directory = path.dirname(fileURLToPath(import.meta.url));
const entry = JSON.parse(await readFile(path.join(directory, 'catalog-entry.json'), 'utf8'));
const compose = await readFile(path.join(directory, 'compose.plugin-chatter.yml'), 'utf8');
const root = path.resolve(directory, '../..');
const gateway = await readFile(path.join(root, 'gateway/server.mjs'), 'utf8');
const composeDocument = await readFile(path.join(root, 'gateway/compose.yaml'), 'utf8');

assert.equal(entry.id, 'chatter');
assert.equal(entry.web.source, '.');
assert.equal(entry.web.dest, 'chatter');
assert.equal(entry.repo, 'https://github.com/atakraccoon/Chatter.git');
assert.equal(entry.hidden, true, 'the draft must stay hidden until Portal supports strict hybrid installs');
assert.equal(entry.bundle.name, 'Chatter Mobile Beta');
assert.equal(entry.bundle.asset, 'chatter-mobile-{version}.tar.gz');
assert.equal(entry.bundle.minVersion, '0.3.0');
assert.ok(entry.exclude.includes('gateway'), 'gateway source must not be copied into the CloudTAK plugin lint tree');
assert.ok(entry.exclude.includes('marketplace'), 'Marketplace packaging files must not be copied into the CloudTAK plugin lint tree');
assert.equal(entry.composeFile, 'marketplace/tak-portal/compose.plugin-chatter.yml');
assert.equal(entry.composeService, 'chatter-gateway');
assert.deepEqual(entry.sidecars, [{ dir: 'gateway', service: 'chatter-gateway', port: 8782 }]);
assert.match(compose, /context:\s*\.\/cloudtak-marketplace-plugins\/chatter/u);
assert.match(compose, /dockerfile:\s*gateway\/Dockerfile/u);
assert.match(compose, /container_name:\s*cloudtak-plugin-chatter-sidecar/u);
assert.match(compose, /CLOUDTAK_API_ORIGIN:\s*http:\/\/api:5000/u);
assert.match(compose, /CHATTER_GATEWAY_PORT:\s*'8782'/u);
assert.match(compose, /127\.0\.0\.1:8782:8782/u);
assert.match(compose, /name:\s*chatter-gateway_chatter_gateway_data/u);
assert.match(entry.additionalActions[0].snippet, /path \/chatter \/chatter\/\*/u);
assert.match(entry.additionalActions[0].snippet, /reverse_proxy cloudtak-plugin-chatter-sidecar:8782/u);
assert.match(entry.additionalActions[0].snippet, /handle @cloudtak_chatter/u);
assert.match(gateway, /isSameCloudTakOrigin/u);
assert.match(composeDocument, /chatter_gateway_data/u);

console.log('Chatter TAK Portal Marketplace package is internally consistent.');
