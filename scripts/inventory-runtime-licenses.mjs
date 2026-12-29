import process from 'node:process';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const runtime = path.join(root, 'runtime');
const lock = JSON.parse(fs.readFileSync(path.join(runtime, 'package-lock.json'), 'utf8'));
const dest = path.join(root, 'licenses/build-inventory');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
const index = [];
const unresolved = [];
let section = 1;
let text = '';
const limit = 250000;
const partName = (n) => `build-dependency-notices-${String(n).padStart(3, '0')}.txt`;
function addNotice(body) {
    if (text && Buffer.byteLength(text) + Buffer.byteLength(body) > limit) {
        fs.writeFileSync(path.join(dest, partName(section++)), text);
        text = '';
    }
    const filename = partName(section);
    text += body;
    return filename;
}
for (const [location, item] of Object.entries(lock.packages || {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (!location || !location.startsWith('node_modules/')) continue;
    const directory = path.join(runtime, location);
    const packageFile = path.join(directory, 'package.json');
    const entry = { path: location, name: item.name || location.split('node_modules/').pop(),
                    version: item.version || '', declaredLicense: item.license || '',
                    dev: Boolean(item.dev), optional: Boolean(item.optional), installed: fs.existsSync(packageFile), notices: [] };
    if (!entry.installed) {
        index.push(entry);
        continue;
    }
    const pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
    entry.name = pkg.name || entry.name;
    entry.version = pkg.version || entry.version;
    entry.declaredLicense = typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license || item.license || '');
    const files = fs.readdirSync(directory).filter((name) => /^(licen[sc]e|copying|notice)([.-].+)?$/i.test(name)).sort();
    if (typeof pkg.license === 'string' && pkg.license.startsWith('SEE LICENSE IN ')) {
        const explicit = pkg.license.slice('SEE LICENSE IN '.length);
        if (!files.includes(explicit) && fs.existsSync(path.join(directory, explicit))) files.push(explicit);
    }
    let body = `\n=== ${entry.name}@${entry.version} | ${location} | ${entry.declaredLicense || 'UNSPECIFIED'} ===\n`;
    for (const name of files) {
        const file = path.join(directory, name);
        if (!fs.statSync(file).isFile()) continue;
        const bytes = fs.readFileSync(file);
        if (bytes.length > 1000000 || bytes.includes(0)) {
            unresolved.push({ path: location, reason: 'license file requires manual review', file: name });
            continue;
        }
        const digest = crypto.createHash('sha256').update(bytes).digest('hex');
        body += `\n--- ${name} (SHA-256 ${digest}) ---\n${bytes.toString('utf8')}\n`;
        entry.notices.push({ file: name, sha256: digest });
    }
    if (!entry.declaredLicense || !entry.notices.length) {
        unresolved.push({ path: location, reason: !entry.declaredLicense ? 'license not declared' : 'no license file in package' });
    }
    entry.noticeFile = addNotice(body);
    index.push(entry);
}
if (text) fs.writeFileSync(path.join(dest, partName(section)), text);
fs.writeFileSync(path.join(dest, 'index.json'), JSON.stringify({
    source: 'runtime/package-lock.json',
    packages: index,
    unresolved
}, null, 2) + '\n');
fs.writeFileSync(path.join(dest, 'summary.json'), JSON.stringify({
    packages: index.length,
    installed: index.filter((x) => x.installed).length,
    missingOrNeedsReview: unresolved.length,
    parts: section
}, null, 2) + '\n');
console.log(`Inventoried ${index.length} locked packages; ${unresolved.length} need license-file review.`);
