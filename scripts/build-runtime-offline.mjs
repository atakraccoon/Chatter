import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import process from 'node:process';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const tooling = dirname(fileURLToPath(import.meta.url));
const root = resolve(tooling, '..');
const build = join(root, 'runtime/dist');
const require = createRequire(import.meta.url);
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');
const modules = new Map();
const chunks = [];

function dependency(specifier, importer) {
    if (specifier === 'vue') return 'hostVue';
    if (specifier === 'opus-decoder') return 'bundledOpus';
    if (!specifier.startsWith('.')) throw new Error(`Unexpected dependency ${specifier} in ${importer}`);
    const path = resolve(dirname(importer), specifier);
    return bundle(extname(path) === '.js' ? path.replace(/\.js$/, '.ts') : path);
}

function bundle(path) {
    const cached = modules.get(path);
    if (cached) return cached;
    const id = `module${modules.size}`;
    modules.set(path, id);
    const input = readFileSync(path, 'utf8');
    const source = extname(path) === '.ts' ? stripTypeScriptTypes(input, { mode: 'transform' }) : input;
    const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    let compiled = '';
    let offset = 0;
    const exports = [];
    for (const node of ast.body) {
        compiled += source.slice(offset, node.start);
        offset = node.end;
        if (node.type === 'ImportDeclaration') {
            const from = dependency(node.source.value, path);
            for (const specifier of node.specifiers) {
                const imported = specifier.type === 'ImportDefaultSpecifier'
                    ? '.default'
                    : specifier.type === 'ImportNamespaceSpecifier' ? '' : `.${specifier.imported.name}`;
                compiled += `const ${specifier.local.name} = ${from}${imported};\n`;
            }
        } else if (node.type === 'ExportDefaultDeclaration') {
            exports.push('default: defaultExport');
            compiled += `const defaultExport = ${source.slice(node.declaration.start, node.declaration.end)};\n`;
        } else if (node.type === 'ExportNamedDeclaration') {
            const decl = node.declaration;
            if (!decl) throw new Error(`Unsupported export in ${path}`);
            compiled += source.slice(decl.start, decl.end);
            if (decl.type === 'VariableDeclaration') {
                for (const declaration of decl.declarations) {
                    if (declaration.id.type !== 'Identifier') throw new Error('Export pattern unsupported');
                    exports.push(declaration.id.name);
                }
            } else if (decl.id?.name) {
                exports.push(decl.id.name);
            } else {
                throw new Error(`Unsupported export declaration ${decl.type}`);
            }
        } else {
            compiled += source.slice(node.start, node.end);
        }
    }
    compiled += source.slice(offset);
    chunks.push(`// ${relative(root, path)}\nconst ${id} = (() => {\n${compiled}\nreturn { ${exports.join(', ')} };\n})();\n`);
    return id;
}

const entry = bundle(join(root, 'runtime/index.ts'));
const opus = readFileSync(join(root, 'runtime/vendor/opus-decoder-0.7.12.min.js.txt'), 'utf8').split('\n//# sourceMappingURL=')[0];
const notices = readFileSync(join(root, 'runtime/OPUS-NOTICES.md'), 'utf8');
const license = readFileSync(join(root, 'LICENSE'), 'utf8');
const compiled = `/*
Chatter - Copyright (C) 2026 Camden Bell (ATAK Raccoon)
Chatter is licensed under the GNU Affero General Public License version 3 only.
Source: https://github.com/atakraccoon/Chatter

${license.replaceAll('*/', '* /')}

${notices.replaceAll('*/', '* /')}
*/\nconst hostVue = globalThis.__CLOUDTAK__?.vue;
if (!hostVue) throw new Error('Chatter requires CloudTAK’s Vue runtime.');
const bundledOpus = (() => {
    const exports = {};
    const module = { exports };
    const require = () => globalThis.Worker;
    ${opus}
    return module.exports;
})();
${chunks.join('\n')}
export default ${entry}.default;
`;
parse(compiled, { ecmaVersion: 'latest', sourceType: 'module' });
const pkg = JSON.parse(readFileSync(join(root, 'runtime/package.json'), 'utf8'));
const config = readFileSync(join(root, 'runtime/vite.config.mjs'), 'utf8');
const manifest = {
    name: config.match(/name: '([^']+)'/)[1],
    version: pkg.version,
    description: pkg.description,
    author: pkg.author,
    license: pkg.license,
    homepage: pkg.homepage,
    cloudtak: config.match(/cloudtak: '([^']+)'/)[1],
    sha256: createHash('sha256').update(compiled).digest('hex')
};
mkdirSync(build, { recursive: true });
writeFileSync(join(build, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(build, 'index.js'), compiled);
const archive = join(build, `chatter-mobile-${pkg.version}.tar.gz`);
execFileSync('tar', ['-czf', archive, '-C', build, 'manifest.json', 'index.js']);
process.stdout.write(`Built ${basename(archive)} with ${modules.size} modules\n`);
