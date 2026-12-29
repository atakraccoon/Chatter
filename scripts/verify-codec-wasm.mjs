/** Extract and verify the two WebAssembly modules in the vendored Opus bundle.
 * Install the locked runtime packages with lifecycle scripts disabled first.
 * Optionally pass the rebuilt Emscripten JS and puff WASM to compare bytes.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const yenc = pathToFileURL(join(root, 'runtime/node_modules/simple-yenc/dist/esm.js'));
const { decode } = await import(yenc.href);
const source = readFileSync(join(root, 'runtime/vendor/opus-decoder-0.7.12.min.js.txt'), 'utf8');
const marker = 'String.raw`dynEncode';
const encoded = [];
for (let position = 0;;) {
    const start = source.indexOf(marker, position);
    if (start < 0) break;
    const contentStart = start + 'String.raw`'.length;
    const end = source.indexOf('`', contentStart);
    assert.notEqual(end, -1, 'unterminated encoded WebAssembly');
    encoded.push(source.slice(contentStart, end));
    position = end + 1;
}
assert.equal(encoded.length, 2, 'expected the puff and Opus WebAssembly modules');
const modules = {
    puff: Buffer.from(decode(encoded[0])),
    opus: inflateRawSync(Buffer.from(decode(encoded[1])))
};
const expected = {
    puff: 'e55e803264dc0f2eb2823141893387f14097dc1f11dc771066aa57abc1271d1f',
    opus: '8b67eda2a46e478f65c24c467dae9eac26293efae6484bfe762b9d1086058b4b'
};
for (const [name, wasm] of Object.entries(modules)) {
    assert.equal(wasm.subarray(0, 4).toString('hex'), '0061736d', `${name} is not WebAssembly`);
    const hash = createHash('sha256').update(wasm).digest('hex');
    assert.equal(hash, expected[name], `${name} does not match the reviewed binary`);
    console.log(`${name}: ${wasm.length} bytes; SHA-256 ${hash}`);
}
const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2) {
    throw new Error('Pass no arguments, or pass the rebuilt EmscriptenWasm.tmp.js and Puff.wasm.');
}
if (args.length === 2) {
    const generated = readFileSync(args[0], 'utf8');
    const match = generated.match(/Module\["wasm"\]\s*=\s*base64Decode\("([A-Za-z0-9+/=]+)"\)/u);
    assert.ok(match, 'rebuilt Emscripten JS does not contain the expected inline WebAssembly');
    assert.deepEqual(Buffer.from(match[1], 'base64'), modules.opus, 'rebuilt Opus bytes differ');
    assert.deepEqual(readFileSync(args[1]), modules.puff, 'rebuilt puff bytes differ');
    console.log('Both rebuilt WebAssembly modules match the bundled bytes.');
}
