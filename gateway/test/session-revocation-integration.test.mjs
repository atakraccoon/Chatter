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
const wsDir = dirname(createRequire(import.meta.url).resolve('ws'));

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

test('a revoked CloudTAK identity closes an active gateway voice socket', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'chatter-revocation-'));
    let revoked = false;
    const cloudtak = createServer((request, response) => {
        if (revoked || request.headers.authorization !== 'Bearer valid-test-token-1234') {
            return response.writeHead(401).end();
        }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ username: 'alpha', tak_callsign: 'Alpha' }));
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
    for (const file of ['request-origin.mjs', 'mobile-enrollment.mjs', 'enroll-complete.js']) {
        await writeFile(join(dir, file), await readFile(join(gatewayDir, file)));
    }
    const monitor = await readFile(join(gatewayDir, 'session-monitor.mjs'), 'utf8');
    await writeFile(join(dir, 'session-monitor.mjs'), monitor.replace('intervalMs = 60000', 'intervalMs = 30'));
    await writeFile(join(dir, 'mrs1-fixture.mjs'), await readFile(join(gatewayDir, 'test/fixtures/mrs1-auth-fixture.mjs')));
    await writeFile(join(dir, 'ptt-audio-worklet.js'), '');
    const source = await readFile(join(gatewayDir, 'server.mjs'), 'utf8');
    await writeFile(join(dir, 'server.mjs'), source.replace("from './mrs1.mjs'", "from './mrs1-fixture.mjs'"));
    child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        env: {
            ...process.env, CHATTER_GATEWAY_PORT: String(gatewayPort),
            CLOUDTAK_API_ORIGIN: `http://127.0.0.1:${profilePort}`,
            CHATTER_DATA_DIR: join(dir, 'data'), MESHRELAY_HOST: 'relay.example.test',
            MESHRELAY_SERVER_FINGERPRINT: 'cd'.repeat(32)
        }, stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    for (let i = 0; i < 100 && !output.includes('listening on'); i++) {
        if (child.exitCode !== null) throw new Error(`Gateway exited: ${output}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(output, /listening on/);
    const base = `http://127.0.0.1:${gatewayPort}`;
    const login = await fetch(`${base}/chatter/mobile/device/login`, {
        method: 'POST', headers: {
            origin: 'capacitor://localhost', authorization: 'Bearer valid-test-token-1234',
            'content-type': 'application/json'
        }, body: JSON.stringify({ agency: 'TEST', username: 'mesh-user', password: 'account-password' })
    });
    assert.equal(login.status, 200);
    const { sessionId } = await login.json();
    socket = new WebSocket(`ws://127.0.0.1:${gatewayPort}/chatter/mobile/ws`, { origin: 'capacitor://localhost' });
    await once(socket, 'open');
    const messages = [];
    socket.on('message', (raw) => { messages.push(JSON.parse(raw.toString())); });
    socket.send(JSON.stringify({ type: 'connect', cloudTakToken: 'valid-test-token-1234', nativeSessionId: sessionId }));
    for (let i = 0; i < 100 && !messages.some((m) => m.type === 'authenticated'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(messages.some((m) => m.type === 'authenticated'));
    const closed = once(socket, 'close');
    revoked = true;
    const [code] = await closed;
    assert.equal(code, 1008);
    assert.ok(messages.some((m) => m.type === 'session-error' && m.cloudTakSessionError === true));
    assert.equal(output.includes('valid-test-token-1234'), false);
});
