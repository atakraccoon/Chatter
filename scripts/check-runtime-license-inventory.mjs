import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = join(root, 'licenses/build-inventory');
const lock = JSON.parse(readFileSync(join(root, 'runtime/package-lock.json'), 'utf8'));
const inventory = JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'));
const summary = JSON.parse(readFileSync(join(directory, 'summary.json'), 'utf8'));
const locked = Object.entries(lock.packages).filter(([path]) => path.startsWith('node_modules/'));
assert.equal(inventory.packages.length, locked.length, 'license inventory has a different package count');
const byPath = new Map(inventory.packages.map((item) => [item.path, item]));
assert.equal(byPath.size, locked.length, 'license inventory has duplicate package paths');
for (const [path, item] of locked) {
    const entry = byPath.get(path);
    assert.ok(entry, `missing license inventory entry: ${path}`);
    assert.equal(entry.version, item.version, `license inventory has an outdated version: ${path}`);
    if (!entry.noticeFile) continue;
    const text = readFileSync(join(directory, entry.noticeFile), 'utf8');
    const section = `\n=== ${entry.name}@${entry.version} | ${entry.path} | ${entry.declaredLicense || 'UNSPECIFIED'} ===\n`;
    const sectionStart = text.indexOf(section);
    assert.ok(sectionStart >= 0, `missing license section: ${path}`);
    const nextSection = text.indexOf('\n=== ', sectionStart + section.length);
    const sectionText = text.slice(sectionStart + section.length, nextSection < 0 ? undefined : nextSection);
    for (const notice of entry.notices) {
        const marker = `\n--- ${notice.file} (SHA-256 ${notice.sha256}) ---\n`;
        const start = sectionText.indexOf(marker);
        assert.ok(start >= 0, `missing license text: ${path}/${notice.file}`);
        const contentStart = start + marker.length;
        const nextMarker = sectionText.slice(contentStart).search(/\n--- .* \(SHA-256 [a-f0-9]{64}\) ---\n/);
        const end = nextMarker < 0 ? sectionText.length : contentStart + nextMarker;
        const content = sectionText.slice(contentStart, end).replace(/\n$/, '');
        assert.equal(createHash('sha256').update(content).digest('hex'), notice.sha256,
            `license text checksum changed: ${path}/${notice.file}`);
    }
}
assert.equal(summary.packages, locked.length, 'license inventory summary is stale');
assert.equal(summary.missingOrNeedsReview, inventory.unresolved.length, 'license review count is stale');
console.log(`Checked ${locked.length} locked packages; ${inventory.unresolved.length} package records lack a separate license file. See THIRD-PARTY-NOTICES.md for review status.`);
