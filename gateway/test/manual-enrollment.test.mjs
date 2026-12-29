import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import process from 'node:process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const gatewayDir = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const wsDir = dirname(require.resolve('ws'));

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

test('manual enrollment enforces identity, device privacy, and sign-in capacity', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'chatter-enrollment-'));
    const cloudtak = createServer((request, response) => {
        const users = { 'Bearer alpha-token-123456': 'alpha', 'Bearer bravo-token-123456': 'bravo' };
        const username = users[request.headers.authorization];
        if (!username || request.url !== '/api/profile') return response.writeHead(401).end();
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ username, tak_callsign: username, system_admin: username === 'alpha' }));
    });
    const profilePort = await listen(cloudtak);
    const spare = createServer();
    const gatewayPort = await listen(spare);
    await new Promise((resolve) => spare.close(resolve));
    let child;
    let socket;
    t.after(async () => {
        socket?.terminate();
        if (child && child.exitCode === null) {
            child.kill('SIGTERM');
            await once(child, 'exit');
        }
        await new Promise((resolve) => cloudtak.close(resolve));
        await rm(dir, { recursive: true, force: true });
    });

    await mkdir(join(dir, 'node_modules'));
    await symlink(wsDir, join(dir, 'node_modules', 'ws'), 'dir');
    for (const file of ['request-origin.mjs', 'mobile-enrollment.mjs', 'enroll-complete.js', 'session-monitor.mjs']) {
        await writeFile(join(dir, file), await readFile(join(gatewayDir, file)));
    }
    await writeFile(join(dir, 'mrs1-fixture.mjs'), await readFile(join(gatewayDir, 'test/fixtures/mrs1-auth-fixture.mjs')));
    await writeFile(join(dir, 'ptt-audio-worklet.js'), '');
    const source = await readFile(join(gatewayDir, 'server.mjs'), 'utf8');
    await writeFile(join(dir, 'server.mjs'), source.replace("from './mrs1.mjs'", "from './mrs1-fixture.mjs'"));
    child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        env: {
            ...process.env,
            CHATTER_GATEWAY_PORT: String(gatewayPort),
            CHATTER_ALLOWED_ORIGIN: 'https://map.example.test',
            CLOUDTAK_API_ORIGIN: `http://127.0.0.1:${profilePort}`,
            CHATTER_DATA_DIR: join(dir, 'data'),
            MESHRELAY_HOST: 'meshrelay.example.test',
            MESHRELAY_SERVER_FINGERPRINT: 'cd'.repeat(32),
            MESHRELAY_ENROLL_URL: 'https://meshrelay.example.test/enroll'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    for (let i = 0; i < 100 && !output.includes('listening on'); i++) {
        if (child.exitCode !== null) throw new Error(`Gateway exited during startup: ${output}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(output, /listening on/);
    const base = `http://127.0.0.1:${gatewayPort}`;
    const origin = 'capacitor://localhost';
    const body = { agency: 'TEST', username: 'mesh-user', code: 'one-time-code' };
    const post = (value, token = 'alpha-token-123456', from = origin) => fetch(`${base}/chatter/mobile/device/enroll-code`, {
        method: 'POST',
        headers: { origin: from, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(value)
    });
    assert.equal((await post(body, 'invalid-token')).status, 401);
    assert.equal((await post(body, 'alpha-token-123456', 'https://bad.example.test')).status, 403);
    assert.equal((await post({ ...body, code: 'account-password' })).status, 401);
    const enrolled = await post(body);
    assert.equal(enrolled.status, 200);
    assert.equal(enrolled.headers.get('set-cookie'), null);
    const result = await enrolled.json();
    assert.equal(result.deviceAvailable, true);
    assert.equal(typeof result.deviceToken, 'string');
    assert.equal(JSON.stringify(result).includes(body.code), false);
    const config = (token, deviceToken = result.deviceToken) => fetch(`${base}/chatter/mobile/config`, {
        headers: { origin, authorization: `Bearer ${token}`, 'x-chatter-device': deviceToken }
    }).then((response) => response.json());
    const ownerConfig = await config('alpha-token-123456');
    assert.equal(ownerConfig.deviceAvailable, true);
    assert.equal(ownerConfig.gatewayProtocol, 'chatter-runtime/1');
    assert.ok(ownerConfig.capabilities.includes('manual-enrollment-v1'));
    assert.equal((await config('bravo-token-123456')).deviceAvailable, false);
    const tampered = (result.deviceToken[0] === 'A' ? 'B' : 'A') + result.deviceToken.slice(1);
    assert.equal((await config('alpha-token-123456', tampered)).deviceAvailable, false);
    socket = new WebSocket(`ws://127.0.0.1:${gatewayPort}/chatter/mobile/ws`, { origin });
    await once(socket, 'open');
    const received = once(socket, 'message');
    socket.send(JSON.stringify({ type: 'connect', cloudTakToken: 'alpha-token-123456', deviceToken: result.deviceToken }));
    const [message] = await received;
    const authenticated = JSON.parse(message.toString());
    assert.equal(authenticated.type, 'authenticated');
    assert.equal(JSON.stringify(authenticated).includes('devkey='), false);
    assert.equal(JSON.stringify(authenticated).includes('ab'.repeat(32)), false);
    socket.terminate();
    const adminHeaders = { origin, authorization: 'Bearer alpha-token-123456' };
    const adminSettings = await (await fetch(`${base}/chatter/mobile/admin/config`, { headers: adminHeaders })).json();
    const update = (token, settings) => fetch(`${base}/chatter/mobile/admin/config`, {
        method: 'PUT',
        headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(settings)
    });
    const disabled = { ...adminSettings, methods: { ...adminSettings.methods, oidc: false } };
    assert.equal((await update('bravo-token-123456', disabled)).status, 403);
    assert.equal((await update('alpha-token-123456', disabled)).status, 200);
    assert.equal((await post(body)).status, 403);
    assert.equal((await config('alpha-token-123456')).deviceAvailable, false);
    assert.equal((await update('alpha-token-123456', adminSettings)).status, 200);
    const login = (password) => fetch(`${base}/chatter/mobile/device/login`, {
        method: 'POST',
        headers: { origin, authorization: 'Bearer alpha-token-123456', 'content-type': 'application/json' },
        body: JSON.stringify({ agency: 'TEST', username: 'mesh-user', password })
    });
    const concurrent = await Promise.all(Array.from({ length: 40 }, () => login('slow-password')));
    assert.equal(concurrent.filter((response) => response.status === 200).length, 32);
    assert.equal(concurrent.filter((response) => response.status === 429).length, 8);
    const pending = await login('account-password');
    assert.equal(pending.status, 200);
    const { sessionId } = await pending.json();
    for (let i = 0; i < 223; i++) assert.equal((await login('account-password')).status, 200);
    const full = await login('account-password');
    assert.equal(full.status, 503);
    assert.equal(full.headers.get('retry-after'), '5');
    socket = new WebSocket(`ws://127.0.0.1:${gatewayPort}/chatter/mobile/ws`, { origin });
    await once(socket, 'open');
    const resumed = once(socket, 'message');
    socket.send(JSON.stringify({ type: 'connect', cloudTakToken: 'alpha-token-123456', nativeSessionId: sessionId }));
    const [resumeMessage] = await resumed;
    assert.equal(JSON.parse(resumeMessage.toString()).type, 'authenticated');
    assert.equal((await login('account-password')).status, 200);
    socket.terminate();
    for (let i = 0; i < 8; i++) assert.equal((await post({ ...body, code: 'invalid' })).status, 401);
    assert.equal((await post(body)).status, 429);
    assert.equal(output.includes(body.code), false);
});
