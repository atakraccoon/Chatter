import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const opusPage = `<!doctype html><meta charset="utf-8"><title>Chatter audio fixture</title>
<script type="module">
import { PttAudioEngine } from '/ptt-audio.js';
window.__chatterAudioPhase = 'engine-create';
try {
  const frames = [];
  const engine = await PttAudioEngine.create('', {
    onAudioFrame: frame => frames.push(frame), onAudioPacketReceived() {}, onAudioActivity() {},
    onWarning: message => { window.__captureWarning = message; }
  }, '/worklet.js');
  window.__chatterAudioPhase = 'audio-frames';
  engine.setCaptureEnabled(true);
  for (let attempt = 0; attempt < 100 && frames.length < 10; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  engine.setCaptureEnabled(false);
  engine.close();
  if (!frames.length) { window.__chatterAudioPhase = 'frame-timeout'; throw new Error('No microphone frames were produced'); }
  if (frames.some(frame => frame[0] !== 0x10)) { window.__chatterAudioPhase = 'pcm-fallback'; throw new Error('Account capture fell back to PCM'); }
  window.__chatterAudioPhase = 'decoder-support';
  const supported = await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 16000, numberOfChannels: 1 });
  if (!supported.supported) { window.__chatterAudioPhase = 'decoder-unsupported'; throw new Error('Browser cannot decode the test Opus stream'); }
  window.__chatterAudioPhase = 'decode';
  let decoded = 0;
  let decodeError = '';
  const decoder = new AudioDecoder({ output: audio => { decoded++; audio.close(); }, error: error => { decodeError = String(error); } });
  decoder.configure({ codec: 'opus', sampleRate: 16000, numberOfChannels: 1 });
  frames.forEach((frame, index) => decoder.decode(new EncodedAudioChunk({
    type: 'key', timestamp: index * 20000, data: frame.subarray(1)
  })));
  await decoder.flush();
  decoder.close();
  if (decodeError || !decoded) { window.__chatterAudioPhase = 'decode-error'; throw new Error('Opus decode failed: ' + decodeError); }
  window.__chatterAudioPhase = 'page-result';
  window.__chatterAudioResult = {
    count: frames.length, decoded, maxLength: Math.max(...frames.map(frame => frame.byteLength)),
    frame: btoa(String.fromCharCode(...frames[0])), warning: window.__captureWarning || ''
  };
  window.__chatterAudioPhase = 'complete';
} catch (error) { window.__chatterAudioResult = { error: String(error && error.stack || error) }; }
</script>`;

const sessionPage = `<!doctype html><meta charset="utf-8"><title>Chatter session fixture</title>
<script type="module">
import * as voice from '/chatter-session.js';
try {
  localStorage.setItem('CapacitorStorage.token', 'fixture-cloudtak-session-token');
  voice.signInMethods.value = { native: true, oidc: false, guest: false };
  voice.callsign.value = 'fixture-sender';
  await voice.signInWithMeshRelay('test', 'sender', 'fixture-password');
  for (let attempt = 0; attempt < 100 && (!voice.authenticated.value || voice.currentChannel.value === undefined); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!voice.authenticated.value || voice.currentChannel.value === undefined) throw new Error('Account session did not connect');
  await voice.enableMicrophone();
  await new Promise(resolve => setTimeout(resolve, 500));
  if (!voice.authenticated.value) throw new Error('Account session disconnected while enabling the microphone');
  if (!voice.microphoneEnabled.value) throw new Error('Microphone did not turn on');
  await voice.startPtt();
  for (let attempt = 0; attempt < 100 && !voice.floorGranted.value; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (!voice.floorGranted.value) throw new Error('Account session did not receive the floor');
  let stats = { frames: 0 };
  for (let attempt = 0; attempt < 100 && stats.frames < 5; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    stats = await (await fetch('/stats')).json();
  }
  if (stats.frames < 5 || stats.codec !== 0x10) throw new Error('Account audio frames were not transmitted');
  voice.releasePtt();
  voice.disableMicrophone();
  window.__chatterAudioResult = { connected: voice.authenticated.value, frames: stats.frames, codec: stats.codec };
} catch (error) { window.__chatterAudioResult = { error: String(error && error.stack || error) }; }
</script>`;

export async function captureBrowserOpus(browserPath, sessionMode = false) {
    const phaseFile = !sessionMode ? process.env.CHATTER_BROWSER_PHASE_FILE : undefined;
    const allowedPhases = new Set(['page-start', 'engine-create', 'audio-frames', 'frame-timeout', 'pcm-fallback',
        'decoder-support', 'decoder-unsupported', 'decode', 'decode-error', 'page-result', 'complete']);
    let phase = 'node-setup';
    const recordPhase = async (next) => {
        if (phase === next) return;
        phase = next;
        if (phaseFile) await writeFile(phaseFile, phase + '\n');
    };
    const directory = await mkdtemp(join(tmpdir(), 'chatter-real-browser-'));
    const transformed = {};
    const modules = sessionMode ? ['audio-output', 'ptt-audio', 'guest-audio', 'chatter-host', 'chatter-session']
        : ['audio-output', 'ptt-audio'];
    for (const name of modules) {
        transformed[`/${name}.js`] = stripTypeScriptTypes(await readFile(join(root, `lib/${name}.ts`), 'utf8'), { mode: 'transform' })
            .replace("from 'vue'", "from '/vue.js'");
    }
    transformed['/worklet.js'] = await readFile(join(root, 'public/chatter/ptt-audio-worklet.js'), 'utf8');
    transformed['/chatter/ptt-audio-worklet.js'] = transformed['/worklet.js'];
    transformed['/vue.js'] = 'export const ref = value => ({ value }); export const computed = get => ({ get value() { return get(); } });';
    const stats = { frames: 0, codec: undefined };
    const app = createServer((request, response) => {
        if (sessionMode && request.url === '/chatter/device/login' && request.method === 'POST') {
            request.resume();
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify({ deviceAvailable: false, sessionId: 'fixture-session', agency: 'test', username: 'sender' }));
            return;
        }
        if (sessionMode && request.url === '/stats') {
            response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(stats)); return;
        }
        if (request.url === '/') { response.setHeader('content-type', 'text/html'); response.end(sessionMode ? sessionPage : opusPage); return; }
        if (typeof transformed[request.url] === 'string') {
            response.setHeader('content-type', 'application/javascript'); response.end(transformed[request.url]); return;
        }
        response.writeHead(404).end();
    });
    const voiceSockets = new WebSocketServer({ noServer: true });
    app.on('upgrade', (request, socket, head) => {
        if (!sessionMode || request.url !== '/chatter/ws') { socket.destroy(); return; }
        voiceSockets.handleUpgrade(request, socket, head, (client) => {
            client.on('message', (raw, binary) => {
                if (binary) { stats.frames += 1; stats.codec = raw[0]; return; }
                const message = JSON.parse(raw.toString());
                if (message.type === 'connect') {
                    client.send(JSON.stringify({ type: 'authenticated', callsign: 'fixture-sender' }));
                    client.send(JSON.stringify({ type: 'channels', channels: [{ id: 0, name: 'Test' }], currentChannel: 0 }));
                } else if (message.type === 'ptt-down') {
                    client.send(JSON.stringify({ type: 'floor-granted', channel: 0 }));
                } else if (message.type === 'ptt-up') {
                    client.send(JSON.stringify({ type: 'floor-released' }));
                }
            });
        });
    });
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
    const spare = createServer();
    spare.listen(0, '127.0.0.1');
    await once(spare, 'listening');
    const debugPort = spare.address().port;
    await new Promise((resolve) => spare.close(resolve));
    let browser;
    let socket;
    let browserLog = '';
    let spawnError;
    let portInUse = false;
    let operationSuccessful = false;
    try {
        await recordPhase('browser-launch');
        browser = spawn(browserPath, [
            '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
            '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
            '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
            `--user-data-dir=${directory}`, `--remote-debugging-port=${debugPort}`,
            `http://127.0.0.1:${app.address().port}/`
        ], { stdio: ['ignore', 'ignore', 'pipe'] });
        browser.once('error', (error) => { spawnError = error; });
        browser.stderr.on('data', (part) => {
            browserLog += part;
            if (/address already in use|EADDRINUSE/i.test(browserLog)) portInUse = true;
        });
        let target;
        await recordPhase('devtools-poll');
        for (let i = 0; i < 300; i += 1) {
            try {
                const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
                const targets = await response.json();
                target = targets.find((item) => item.type === 'page' && item.webSocketDebuggerUrl
                    && item.url?.startsWith(`http://127.0.0.1:${app.address().port}/`));
                if (target) break;
            } catch { /* Chrome is still starting. */ }
            if (spawnError) {
                const allowedCodes = new Set(['ENOENT', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE']);
                const code = allowedCodes.has(spawnError.code) ? spawnError.code.toLowerCase() : 'other';
                await recordPhase(`spawn-${code}`);
                throw spawnError;
            }
            if (browser.exitCode !== null || browser.signalCode !== null) {
                await recordPhase(portInUse ? 'debug-port-busy' : 'browser-exited');
                throw new Error(`Chrome exited before starting: ${browserLog}`);
            }
            await delay(50);
        }
        if (!target) {
            await recordPhase(portInUse ? 'debug-port-busy' : 'devtools-timeout');
            throw new Error(`Chrome DevTools did not start: ${browserLog}`);
        }
        await recordPhase('devtools-websocket');
        socket = new WebSocket(target.webSocketDebuggerUrl);
        try {
            await once(socket, 'open');
        } catch (error) {
            await recordPhase('devtools-websocket-error');
            throw error;
        }
        await recordPhase('page-start');
        const waiting = new Map();
        let nextId = 0;
        socket.on('message', (raw) => {
            const message = JSON.parse(raw.toString());
            const entry = waiting.get(message.id);
            if (!entry) return;
            waiting.delete(message.id);
            if (message.error) entry.reject(new Error(message.error.message));
            else entry.resolve(message.result);
        });
        const evaluate = (expression) => new Promise((resolve, reject) => {
            const id = ++nextId;
            waiting.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
        });
        let result;
        for (let i = 0; i < 400; i += 1) {
            const observed = (await evaluate('({ phase: window.__chatterAudioPhase, result: window.__chatterAudioResult })')).result.value;
            if (observed && allowedPhases.has(observed.phase)) await recordPhase(observed.phase);
            result = observed?.result;
            if (result) break;
            if (browser.exitCode !== null) throw new Error(`Chrome exited during audio capture: ${browserLog}`);
            await delay(50);
        }
        if (!result) throw new Error(`Chrome did not finish the audio test: ${browserLog}`);
        if (result.error) throw new Error(result.error);
        await recordPhase('node-validation');
        if (sessionMode) {
            operationSuccessful = true;
            return result;
        }
        if (result.maxLength >= 900) {
            await recordPhase('oversized-frame');
            throw new Error(`Encoded Opus frame was too large: ${result.maxLength}`);
        }
        await recordPhase('node-conversion');
        const output = { ...result, frame: Buffer.from(result.frame, 'base64') };
        operationSuccessful = true;
        return output;
    } finally {
        // The diagnostics file contains only a predefined phase label, never logs or exception data.
        if (phaseFile) await writeFile(phaseFile, phase + '\n');
        if (operationSuccessful) await recordPhase('cleanup-socket');
        socket?.terminate();
        if (operationSuccessful) await recordPhase('cleanup-browser');
        if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
            browser.kill('SIGTERM');
            await once(browser, 'exit');
        }
        if (operationSuccessful) await recordPhase('cleanup-voice');
        for (const client of voiceSockets.clients) client.terminate();
        voiceSockets.close();
        if (operationSuccessful) await recordPhase('cleanup-http');
        await new Promise((resolve) => app.close(resolve));
        if (operationSuccessful) await recordPhase('cleanup-directory');
        try {
            await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        } catch (error) {
            if (operationSuccessful) {
                const allowedCodes = new Set(['ENOTEMPTY', 'EBUSY', 'EPERM', 'EACCES']);
                const code = allowedCodes.has(error?.code) ? error.code.toLowerCase() : 'other';
                await recordPhase(`cleanup-dir-${code}`);
            }
            throw error;
        }
        if (operationSuccessful) await recordPhase('test-assertions');
    }
}
