import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { authenticate, createHeartbeatPacket, createJoinPacket, parseAudioPacket, parseChannelNames } from '../mrs1.mjs';
import { captureBrowserOpus } from './fixtures/browser-opus-capture.mjs';

const gatewayDir = dirname(dirname(fileURLToPath(import.meta.url)));
const wsDir = dirname(createRequire(import.meta.url).resolve('ws'));
const binary = process.env.CHATTER_MESHRELAY_BINARY;
const scenario = process.env.CHATTER_AUDIO_SCENARIO || 'all';
const checkpoint = process.env.CHATTER_AUDIO_CHECKPOINT || '';
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
const origin = 'https://map.example.test';
const token = 'test-cloudtak-session-token';
const password = 'test-only-password';

async function waitFor(predicate, description, timeout = 10000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        if (predicate()) return;
        await delay(20);
    }
    throw new Error(`Timed out waiting for ${description}`);
}

async function freeTcpPort() {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise((resolveClose) => server.close(resolveClose));
    return port;
}

async function freeUdpPort() {
    const socket = dgram.createSocket('udp4');
    socket.bind(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise((resolveClose) => socket.close(resolveClose));
    return port;
}

async function stop(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    await once(child, 'exit');
}

test('account audio reaches stock MeshRelay and exposes a size-sensitive network failure', {
    skip: !binary && 'Set CHATTER_MESHRELAY_BINARY to the verified v4.19.0 executable',
    timeout: 60000
}, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'chatter-stock-meshrelay-'));
    const children = [];
    let receiver;
    let proxy;
    let cloudtak;
    let serverLog = '';
    t.after(async () => {
        for (const child of children.reverse()) await stop(child);
        if (receiver) await receiver.close();
        if (proxy) await new Promise((resolveClose) => proxy.close(resolveClose));
        if (cloudtak) await new Promise((resolveClose) => cloudtak.close(resolveClose));
        await rm(directory, { recursive: true, force: true });
    });

    const relayPort = await freeUdpPort();
    const webPort = await freeTcpPort();
    const { privateKey, publicKey } = generateKeyPairSync('x25519');
    const privateBytes = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
    const publicBytes = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
    const fingerprint = createHash('sha256').update(publicBytes).digest('hex');
    const passwordHash = createHash('sha256').update(password).digest('hex');
    await writeFile(join(directory, 'server_identity.key'), `${privateBytes.toString('hex')}\n`, { mode: 0o600 });
    await writeFile(join(directory, 'config.json'), JSON.stringify({
        ptt_port: relayPort, web_port: webPort, web_bind: '127.0.0.1',
        users_file: 'users.json', agencies_file: 'agencies.json', web_admins_file: 'web_admins.json'
    }));
    await writeFile(join(directory, 'agencies.json'), JSON.stringify([
        { id: 'test', name: 'Test', floor_control: true }
    ]));
    await writeFile(join(directory, 'users.json'), JSON.stringify(['sender', 'receiver'].map((username) => ({
        username, name: username, agency_id: 'test', role: 'user', password_hash: passwordHash
    }))));
    const testGateway = join(directory, 'app');
    await mkdir(join(testGateway, 'node_modules'), { recursive: true });
    await symlink(wsDir, join(testGateway, 'node_modules', 'ws'), 'dir');
    for (const file of ['server.mjs', 'mrs1.mjs', 'request-origin.mjs', 'mobile-enrollment.mjs', 'enroll-complete.js', 'session-monitor.mjs']) {
        await writeFile(join(testGateway, file), await readFile(join(gatewayDir, file)));
    }
    await writeFile(join(testGateway, 'ptt-audio-worklet.js'),
        await readFile(join(gatewayDir, '../public/chatter/ptt-audio-worklet.js')));
    const relay = spawn(resolve(binary), ['-config', 'config.json'], {
        cwd: directory, env: { ...process.env, MESHRELAY_ADMIN_PASSWORD: 'test-only-admin-password' },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    children.push(relay);
    relay.stdout.on('data', (part) => { serverLog += part; });
    relay.stderr.on('data', (part) => { serverLog += part; });
    await waitFor(() => serverLog.includes('MeshRelay server listening on UDP port'), 'stock MeshRelay startup', 20000);
    assert.equal(relay.exitCode, null, serverLog);
    if (scenario === 'limited-opus' && checkpoint === 'server') return;

    const receiverLogin = await authenticate({
        host: '127.0.0.1', port: relayPort, serverFingerprint: fingerprint,
        agency: 'test', username: 'receiver', credential: password
    });
    receiver = receiverLogin.session;
    let receiverJoined = false;
    const receivedAudio = [];
    receiver.onPacket = (packet) => {
        if (parseChannelNames(packet)) receiverJoined = true;
        const audio = parseAudioPacket(packet);
        if (audio) receivedAudio.push(audio);
    };
    await receiver.send(createJoinPacket('fixture-receiver', 0));
    await receiver.send(createHeartbeatPacket('fixture-receiver'));
    await waitFor(() => receiverJoined, 'receiver joining the test channel');
    if (scenario === 'limited-opus' && checkpoint === 'receiver') return;

    cloudtak = createServer((request, response) => {
        if (request.url !== '/api/profile' || request.headers.authorization !== `Bearer ${token}`) return response.writeHead(401).end();
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ username: 'cloudtak-test', tak_callsign: 'fixture-sender' }));
    });
    cloudtak.listen(0, '127.0.0.1');
    await once(cloudtak, 'listening');
    const profilePort = cloudtak.address().port;

    async function runScenario(targetPort, expectedDelivery, frame, name) {
        const gatewayPort = await freeTcpPort();
        const dataDir = join(directory, `gateway-${name}`);
        await mkdir(dataDir);
        const gateway = spawn(process.execPath, [join(testGateway, 'server.mjs')], {
            env: {
                ...process.env,
                CHATTER_GATEWAY_PORT: String(gatewayPort), CHATTER_ALLOWED_ORIGIN: origin,
                CLOUDTAK_API_ORIGIN: `http://127.0.0.1:${profilePort}`, CHATTER_DATA_DIR: dataDir,
                MESHRELAY_HOST: '127.0.0.1', MESHRELAY_PORT: String(targetPort),
                MESHRELAY_SERVER_FINGERPRINT: fingerprint
            }, stdio: ['ignore', 'pipe', 'pipe']
        });
        children.push(gateway);
        let gatewayLog = '';
        gateway.stdout.on('data', (part) => { gatewayLog += part; });
        gateway.stderr.on('data', (part) => { gatewayLog += part; });
        await waitFor(() => gatewayLog.includes('listening on'), 'gateway startup');
        const login = await fetch(`http://127.0.0.1:${gatewayPort}/chatter/device/login`, {
            method: 'POST', headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ agency: 'test', username: 'sender', password })
        });
        if (login.status !== 200) throw new Error(`Gateway login failed (${login.status}): ${await login.text()}\n${gatewayLog}`);
        const { sessionId, deviceAvailable } = await login.json();
        assert.equal(deviceAvailable, false, 'Password login has no persistent device credential');
        assert.ok(sessionId);
        if (scenario === 'limited-opus' && checkpoint === 'login') return;
        const socket = new WebSocket(`ws://127.0.0.1:${gatewayPort}/chatter/ws`, { origin });
        const replies = [];
        socket.on('message', (data, binaryMessage) => { if (!binaryMessage) replies.push(JSON.parse(data.toString())); });
        await once(socket, 'open');
        socket.send(JSON.stringify({ type: 'connect', cloudTakToken: token, nativeSessionId: sessionId }));
        await waitFor(() => replies.some((reply) => reply.type === 'channels'), 'sender joining the test channel');
        socket.send(JSON.stringify({ type: 'ptt-down' }));
        await waitFor(() => replies.some((reply) => reply.type === 'floor-granted'), 'floor grant');
        if (scenario === 'limited-opus' && checkpoint === 'floor') return;
        const before = receivedAudio.length;
        const duration = expectedDelivery ? 800 : 4300;
        const end = Date.now() + duration;
        while (Date.now() < end) {
            socket.send(frame);
            await delay(20);
        }
        if (expectedDelivery) {
            await waitFor(() => receivedAudio.length > before, 'receiving account PCM audio');
            assert.deepEqual(receivedAudio[before].audioData, frame.subarray(1));
            assert.equal(receivedAudio[before].codec, frame[0]);
        } else {
            assert.equal(receivedAudio.length, before, 'The deliberately dropped large datagrams must not be relayed');
            await waitFor(() => replies.some((reply) => reply.type === 'floor-state' && !reply.holder), 'dead-man floor release', 5000);
            await waitFor(() => replies.some((reply) => reply.type === 'floor-error'), 'floor-loss notification', 5000);
        }
        socket.send(JSON.stringify({ type: 'ptt-up' }));
        socket.close();
        await once(socket, 'close');
        await stop(gateway);
        await delay(100);
    }

    if (scenario === 'all' || scenario === 'direct-pcm') {
        await runScenario(relayPort, true, Buffer.alloc(1281), 'direct-pcm');
    }
    if (scenario === 'direct-pcm') return;
    let droppedLargeDatagrams = 0;
    let client;
    proxy = dgram.createSocket('udp4');
    proxy.on('message', (packet, remote) => {
        if (remote.address === '127.0.0.1' && remote.port === relayPort) {
            if (client) proxy.send(packet, client.port, client.address);
            return;
        }
        client = remote;
        if (packet.length > 900) { droppedLargeDatagrams += 1; return; }
        proxy.send(packet, relayPort, '127.0.0.1');
    });
    proxy.bind(0, '127.0.0.1');
    await once(proxy, 'listening');
    if (scenario === 'all' || scenario === 'limited-pcm') {
        await runScenario(proxy.address().port, false, Buffer.alloc(1281), 'limited-pcm');
        assert.ok(droppedLargeDatagrams > 0);
        assert.match(serverLog, /dead-man timeout/);
        t.diagnostic(`The test-only size filter dropped ${droppedLargeDatagrams} account audio datagrams.`);
    }
    if ((scenario === 'all' || scenario === 'limited-opus') && process.env.CHATTER_BROWSER_BINARY) {
        const browser = await captureBrowserOpus(process.env.CHATTER_BROWSER_BINARY);
        assert.equal(browser.frame[0], 0x10);
        assert.ok(browser.count > 0 && browser.decoded > 0);
        if (checkpoint === 'browser') return;
        await runScenario(proxy.address().port, true, browser.frame, 'limited-opus');
        t.diagnostic(`Real Chromium captured ${browser.count} Opus frames; max length ${browser.maxLength} bytes, ${browser.decoded} decoded.`);
    } else if (scenario === 'all' || scenario === 'limited-opus') {
        t.diagnostic('Set CHATTER_BROWSER_BINARY to test real-browser Opus capture through the size filter.');
        if (scenario === 'limited-opus') throw new Error('A browser binary is required for the limited Opus scenario');
    }
});
