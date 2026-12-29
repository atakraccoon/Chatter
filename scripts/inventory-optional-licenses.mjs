import process from 'node:process';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Retrieve platform-specific packages that npm ci did not install on this runner.
// npm pack inspects the exact locked version without running package scripts.
const dest = path.join(process.cwd(), 'licenses/build-inventory');
const indexFile = path.join(dest, 'index.json');
const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
const summary = JSON.parse(fs.readFileSync(path.join(dest, 'summary.json'), 'utf8'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'chatter-license-pack-'));
let part = 1, contents = '';
const limit = 250000;
const partName = () => `optional-dependency-notices-${String(part).padStart(3, '0')}.txt`;
function add(body) {
    if (contents && Buffer.byteLength(contents) + Buffer.byteLength(body) > limit) {
        fs.writeFileSync(path.join(dest, partName()), contents);
        contents = '';
        part++;
    }
    const name = partName();
    contents += body;
    return name;
}
try {
    for (const entry of index.packages.filter((item) => !item.installed)) {
        const output = execFileSync('npm', [
            'pack', '--ignore-scripts', '--json', '--pack-destination', temp,
            `${entry.name}@${entry.version}`
        ], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
        const packed = JSON.parse(output)[0];
        if (packed.name !== entry.name || packed.version !== entry.version)
            throw new Error(`Unexpected npm package identity for ${entry.name}`);
        const archive = path.join(temp, packed.filename);
        const paths = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
            .split('\n').filter((name) => /^package\/(licen[sc]e|copying|notice)([.-].+)?$/i.test(name)).sort();
        let body = `\n=== ${entry.name}@${entry.version} | ${entry.path} | ${entry.declaredLicense || 'UNSPECIFIED'} ===\n`;
        for (const file of paths) {
            const bytes = execFileSync('tar', ['-xOzf', archive, file], { maxBuffer: 1024 * 1024 });
            const digest = crypto.createHash('sha256').update(bytes).digest('hex');
            body += `\n--- ${file.slice(8)} (SHA-256 ${digest}) ---\n${bytes.toString('utf8')}\n`;
            entry.notices.push({ file: file.slice(8), sha256: digest });
        }
        entry.noticeFile = add(body);
        entry.retrievedFromPackageTarball = true;
        if (!entry.notices.length || !entry.declaredLicense) {
            index.unresolved.push({ path: entry.path, reason: !entry.declaredLicense
                ? 'license not declared' : 'no license file in package' });
        }
        fs.unlinkSync(archive);
    }
    if (contents) fs.writeFileSync(path.join(dest, partName()), contents);
    summary.retrievedOptional = index.packages.filter((item) => item.retrievedFromPackageTarball).length;
    summary.missingOrNeedsReview = index.unresolved.length;
    summary.optionalParts = part;
    fs.writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n');
    fs.writeFileSync(path.join(dest, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(`Retrieved ${summary.retrievedOptional} optional package notices; ${summary.missingOrNeedsReview} need review.`);
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
