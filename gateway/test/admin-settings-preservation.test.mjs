import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const gatewayDir = dirname(dirname(fileURLToPath(import.meta.url)));
const wsDir = dirname(createRequire(import.meta.url).resolve('ws'));
const fingerprint = 'ab'.repeat(32);
const token = 'synthetic-test-token-12345';
const headers = { origin: 'https://cloudtak.example.org', authorization: `Bearer ${token}`, 'content-type': 'application/json' };

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

async function startGateway(t, seed) {
    const dir = await mkdtemp(join(tmpdir(), 'chatter-admin-settings-'));
    const api = createServer((request, response) => {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ username: 'fixture-admin', system_admin: true, tak_callsign: 'TEST' }));
    });
    const apiPort = await listen(api);
    const spare = createServer();
    const gatewayPort = await listen(spare);
    await new Promise((resolve) => spare.close(resolve));
    let child;
    t.after(async () => {
        if (child && child.exitCode === null) {
            child.kill('SIGTERM');
            await once(child, 'exit');
        }
        await new Promise((resolve) => api.close(resolve));
        await rm(dir, { recursive: true, force: true });
    });
    await mkdir(join(dir, 'node_modules'));
    await symlink(wsDir, join(dir, 'node_modules', 'ws'), 'dir');
    for (const file of ['server.mjs', 'mrs1.mjs', 'request-origin.mjs', 'mobile-enrollment.mjs', 'enroll-complete.js', 'session-monitor.mjs']) {
        await cp(join(gatewayDir, file), join(dir, file));
    }
    await writeFile(join(dir, 'ptt-audio-worklet.js'), '');
    if (seed) {
        await mkdir(join(dir, 'data'));
        await writeFile(join(dir, 'data/chatter-config.json'), JSON.stringify(seed));
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MESHRELAY_') && !key.startsWith('CHATTER_')));
    child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        env: { ...env, CHATTER_GATEWAY_PORT: String(gatewayPort), CHATTER_DATA_DIR: join(dir, 'data'),
            CLOUDTAK_API_ORIGIN: `http://127.0.0.1:${apiPort}`, CHATTER_ALLOWED_ORIGIN: 'https://cloudtak.example.org' },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    for (let i = 0; i < 150 && !output.includes('listening on'); i++) {
        if (child.exitCode !== null) throw new Error(`Gateway exited: ${output}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(output, /listening on/);
    const base = `http://127.0.0.1:${gatewayPort}`;
    async function request(path, options = {}) {
        const response = await fetch(`${base}/chatter${path}`, { headers, ...options });
        return { status: response.status, body: await response.json() };
    }
    return { request };
}

test('fresh account and guest settings save while the inert hidden organization setting is preserved', async (t) => {
    const { request } = await startGateway(t);
    const initial = await request('/admin/config');
    assert.equal(initial.status, 200);
    assert.equal(initial.body.methods.oidc, true);
    assert.equal(initial.body.meshRelayEnrollUrl, '');
    const account = { ...initial.body, meshRelayHost: 'relay.example.org', meshRelayPort: 5000,
        meshRelayServerFingerprint: fingerprint };
    let result = await request('/admin/config', { method: 'PUT', body: JSON.stringify(account) });
    assert.equal(result.status, 200, result.body.message);
    let saved = await request('/admin/config');
    assert.equal(saved.body.methods.oidc, true);
    assert.equal(saved.body.meshRelayEnrollUrl, '');
    let visible = await request('/config');
    assert.equal(visible.body.methods.native, true);
    assert.equal(visible.body.methods.oidc, false);

    const guest = { ...saved.body, meshRelayHost: '', meshRelayServerFingerprint: '',
        methods: { ...saved.body.methods, native: false, guest: true },
        guestEvents: [{ label: 'Test event', url: `https://relay.example.org/guest#${'a'.repeat(24)}` }] };
    result = await request('/admin/config', { method: 'PUT', body: JSON.stringify(guest) });
    assert.equal(result.status, 200, result.body.message);
    saved = await request('/admin/config');
    assert.equal(saved.body.methods.oidc, true);
    visible = await request('/config');
    assert.equal(visible.body.methods.guest, true);
    assert.equal(visible.body.methods.oidc, false);

    saved.body.methods.oidc = false;
    assert.equal((await request('/admin/config', { method: 'PUT', body: JSON.stringify(saved.body) })).status, 200);
    saved.body.methods.oidc = true;
    result = await request('/admin/config', { method: 'PUT', body: JSON.stringify(saved.body) });
    assert.equal(result.status, 400);
    assert.match(result.body.message, /enroll URL/);
});

test('an existing configured organization setting survives unrelated administrator saves', async (t) => {
    const seed = { meshRelayHost: 'relay.example.org', meshRelayPort: 5000,
        meshRelayServerFingerprint: fingerprint, meshRelayEnrollUrl: 'https://relay.example.org/enroll',
        callsignMode: 'cloudtak', callsignPrompt: 'Callsign',
        methods: { native: true, oidc: true, guest: false }, guestEvents: [] };
    const { request } = await startGateway(t, seed);
    const current = await request('/admin/config');
    current.body.callsignPrompt = 'Radio name';
    const result = await request('/admin/config', { method: 'PUT', body: JSON.stringify(current.body) });
    assert.equal(result.status, 200, result.body.message);
    const saved = await request('/admin/config');
    assert.equal(saved.body.methods.oidc, true);
    assert.equal(saved.body.meshRelayEnrollUrl, seed.meshRelayEnrollUrl);
});
