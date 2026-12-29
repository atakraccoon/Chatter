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

async function freePort() {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolve) => server.close(resolve));
    return port;
}

async function rejectedAtCapacity(url) {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(url, { origin: 'capacitor://localhost' });
        socket.once('unexpected-response', (_request, response) => {
            const status = response.statusCode;
            response.resume();
            socket.terminate();
            resolve(status);
        });
        socket.once('open', () => { socket.terminate(); reject(new Error('Capacity limit did not reject the socket')); });
        socket.once('error', reject);
    });
}

test('the gateway caps open unauthenticated sockets and releases capacity after close', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'chatter-capacity-'));
    const port = await freePort();
    let child;
    const sockets = [];
    t.after(async () => {
        for (const socket of sockets) socket.terminate();
        if (child && child.exitCode === null) {
            child.kill('SIGTERM');
            await once(child, 'exit');
        }
        await rm(dir, { recursive: true, force: true });
    });
    await mkdir(join(dir, 'node_modules'));
    await symlink(wsDir, join(dir, 'node_modules', 'ws'), 'dir');
    for (const name of ['server.mjs', 'mrs1.mjs', 'request-origin.mjs', 'mobile-enrollment.mjs', 'session-monitor.mjs', 'enroll-complete.js']) {
        await writeFile(join(dir, name), await readFile(join(gatewayDir, name)));
    }
    await writeFile(join(dir, 'ptt-audio-worklet.js'), '');
    child = spawn(process.execPath, [join(dir, 'server.mjs')], {
        env: {
            ...process.env, CHATTER_GATEWAY_PORT: String(port), CHATTER_MAX_WEBSOCKETS: '2',
            CLOUDTAK_API_ORIGIN: 'http://127.0.0.1:59999', CHATTER_DATA_DIR: join(dir, 'data')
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
    const url = `ws://127.0.0.1:${port}/chatter/mobile/ws`;
    for (let i = 0; i < 2; i++) {
        const socket = new WebSocket(url, { origin: 'capacitor://localhost' });
        sockets.push(socket);
        await once(socket, 'open');
    }
    assert.equal(await rejectedAtCapacity(url), 503);
    const closed = once(sockets[0], 'close');
    sockets[0].close();
    await closed;
    const replacement = new WebSocket(url, { origin: 'capacitor://localhost' });
    sockets.push(replacement);
    await once(replacement, 'open');
});
