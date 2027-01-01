import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const gatewayDir = dirname(dirname(fileURLToPath(import.meta.url)));
const wsDir = dirname(createRequire(import.meta.url).resolve('ws'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(predicate, detail) {
    for (let n = 0; n < 300; n += 1) {
        if (predicate()) return;
        await sleep(10);
    }
    throw new Error(`Timed out waiting for ${detail}`);
}

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

test('account audio reaches the MeshRelay transport only while the floor is held', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'chatter-account-audio-'));
    const cloudtak = createServer((request, response) => {
        if (request.url !== '/api/profile' || request.headers.authorization !== 'Bearer fixture-session-token-1234') {
            return response.writeHead(401).end();
        }
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ username: 'fixture', tak_callsign: 'fixture-callsign' }));
    });
    const cloudtakPort = await listen(cloudtak);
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
        await rm(directory, { recursive: true, force: true });
    });
    await mkdir(join(directory, 'node_modules'));
    await symlink(wsDir, join(directory, 'node_modules', 'ws'), 'dir');
    for (const file of ['request-origin.mjs', 'mobile-enrollment.mjs', 'enroll-complete.js', 'session-monitor.mjs']) {
        await writeFile(join(directory, file), await readFile(join(gatewayDir, file)));
    }
    await writeFile(join(directory, 'mrs1-fixture.mjs'), await readFile(join(gatewayDir, 'test/fixtures/mrs1-audio-fixture.mjs')));
    await writeFile(join(directory, 'ptt-audio-worklet.js'), '');
    const source = await readFile(join(gatewayDir, 'server.mjs'), 'utf8');
    await writeFile(join(directory, 'server.mjs'), source.replace("from './mrs1.mjs'", "from './mrs1-fixture.mjs'"));
    child = spawn(process.execPath, [join(directory, 'server.mjs')], {
        env: {
            ...process.env,
            CHATTER_GATEWAY_PORT: String(gatewayPort),
            CHATTER_ALLOWED_ORIGIN: 'https://map.example.test',
            CLOUDTAK_API_ORIGIN: `http://127.0.0.1:${cloudtakPort}`,
            CHATTER_DATA_DIR: join(directory, 'data'),
            MESHRELAY_HOST: 'meshrelay.example.test',
            MESHRELAY_SERVER_FINGERPRINT: 'cd'.repeat(32)
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    await until(() => output.includes('listening on'), 'gateway startup');
    const origin = 'https://map.example.test';
    const login = await fetch(`http://127.0.0.1:${gatewayPort}/chatter/device/login`, {
        method: 'POST',
        headers: { origin, authorization: 'Bearer fixture-session-token-1234', 'content-type': 'application/json' },
        body: JSON.stringify({ agency: 'TEST', username: 'fixture', password: 'fixture-password' })
    });
    assert.equal(login.status, 200);
    const { sessionId } = await login.json();
    assert.ok(sessionId);
    socket = new WebSocket(`ws://127.0.0.1:${gatewayPort}/chatter/ws`, { origin });
    const replies = [];
    socket.on('message', (data, binary) => { if (!binary) replies.push(JSON.parse(data.toString())); });
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'connect', cloudTakToken: 'fixture-session-token-1234', nativeSessionId: sessionId }));
    await until(() => replies.some((reply) => reply.type === 'channels'), 'channel confirmation');

    const pcmFrame = Buffer.alloc(1281);
    socket.send(pcmFrame);
    await sleep(40);
    assert.doesNotMatch(output, /AUDIO-FORWARDED/);

    socket.send(JSON.stringify({ type: 'ptt-down' }));
    await until(() => replies.some((reply) => reply.type === 'floor-granted'), 'floor grant');
    socket.send(pcmFrame);
    await until(() => output.includes('AUDIO-FORWARDED:0:1280'), 'forwarded account PCM frame');

    const timeoutFrame = Buffer.from(pcmFrame);
    timeoutFrame[1] = 1;
    socket.send(timeoutFrame);
    await until(() => replies.some((reply) => reply.type === 'floor-error'), 'notification that the floor was lost');
    const afterIdle = output.split('AUDIO-FORWARDED:0:1280').length - 1;
    socket.send(pcmFrame);
    await sleep(40);
    assert.equal(output.split('AUDIO-FORWARDED:0:1280').length - 1, afterIdle,
        'Audio must stop when MeshRelay releases the floor');

    socket.send(JSON.stringify({ type: 'ptt-down' }));
    await until(() => replies.some((reply) => reply.type === 'floor-queued'), 'a queued floor request');
    await until(() => replies.filter((reply) => reply.type === 'floor-granted').length === 2, 'a queued floor grant');
    assert.equal(replies.filter((reply) => reply.type === 'floor-error').length, 1,
        'An idle notification while queued must not cancel the queued request');
    socket.send(pcmFrame);
    await until(() => output.split('AUDIO-FORWARDED:0:1280').length - 1 === afterIdle + 1, 'audio after queue grant');

    socket.send(JSON.stringify({ type: 'ptt-up' }));
    await until(() => replies.some((reply) => reply.type === 'floor-released'), 'floor release');
    const count = output.split('AUDIO-FORWARDED:0:1280').length - 1;
    socket.send(pcmFrame);
    await sleep(40);
    assert.equal(output.split('AUDIO-FORWARDED:0:1280').length - 1, count);
});
