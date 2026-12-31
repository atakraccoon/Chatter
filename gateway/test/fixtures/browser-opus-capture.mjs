import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const page = `<!doctype html><meta charset="utf-8"><title>Chatter audio fixture</title>
<script type="module">
import { PttAudioEngine } from '/ptt-audio.js';
try {
  const frames = [];
  const engine = await PttAudioEngine.create('', {
    onAudioFrame: frame => frames.push(frame), onAudioPacketReceived() {}, onAudioActivity() {},
    onWarning: message => { window.__captureWarning = message; }
  }, '/worklet.js');
  engine.setCaptureEnabled(true);
  await new Promise(resolve => setTimeout(resolve, 1800));
  engine.setCaptureEnabled(false);
  engine.close();
  if (!frames.length) throw new Error('No microphone frames were produced');
  if (frames.some(frame => frame[0] !== 0x10)) throw new Error('Account capture fell back to PCM');
  const supported = await AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 16000, numberOfChannels: 1 });
  if (!supported.supported) throw new Error('Browser cannot decode the test Opus stream');
  let decoded = 0;
  let decodeError = '';
  const decoder = new AudioDecoder({ output: audio => { decoded++; audio.close(); }, error: error => { decodeError = String(error); } });
  decoder.configure({ codec: 'opus', sampleRate: 16000, numberOfChannels: 1 });
  frames.forEach((frame, index) => decoder.decode(new EncodedAudioChunk({
    type: 'key', timestamp: index * 20000, data: frame.subarray(1)
  })));
  await decoder.flush();
  decoder.close();
  if (decodeError || !decoded) throw new Error('Opus decode failed: ' + decodeError);
  window.__chatterAudioResult = {
    count: frames.length, decoded, maxLength: Math.max(...frames.map(frame => frame.byteLength)),
    frame: btoa(String.fromCharCode(...frames[0])), warning: window.__captureWarning || ''
  };
} catch (error) { window.__chatterAudioResult = { error: String(error && error.stack || error) }; }
</script>`;

export async function captureBrowserOpus(browserPath) {
    const directory = await mkdtemp(join(tmpdir(), 'chatter-real-browser-'));
    const transformed = {};
    for (const name of ['audio-output', 'ptt-audio']) {
        transformed[`/${name}.js`] = stripTypeScriptTypes(await readFile(join(root, `lib/${name}.ts`), 'utf8'), { mode: 'transform' });
    }
    transformed['/worklet.js'] = await readFile(join(root, 'public/chatter/ptt-audio-worklet.js'), 'utf8');
    const app = createServer((request, response) => {
        if (request.url === '/') { response.setHeader('content-type', 'text/html'); response.end(page); return; }
        if (typeof transformed[request.url] === 'string') {
            response.setHeader('content-type', 'application/javascript'); response.end(transformed[request.url]); return;
        }
        response.writeHead(404).end();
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
    try {
        browser = spawn(browserPath, [
            '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
            '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
            '--autoplay-policy=no-user-gesture-required', '--disable-background-networking',
            `--user-data-dir=${directory}`, `--remote-debugging-port=${debugPort}`,
            `http://127.0.0.1:${app.address().port}/`
        ], { stdio: ['ignore', 'ignore', 'pipe'] });
        browser.stderr.on('data', (part) => { browserLog += part; });
        let target;
        for (let i = 0; i < 300; i += 1) {
            try {
                const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
                const targets = await response.json();
                target = targets.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
                if (target) break;
            } catch { /* Chrome is still starting. */ }
            if (browser.exitCode !== null) throw new Error(`Chrome exited before starting: ${browserLog}`);
            await delay(50);
        }
        if (!target) throw new Error(`Chrome DevTools did not start: ${browserLog}`);
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await once(socket, 'open');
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
            result = (await evaluate('window.__chatterAudioResult')).result.value;
            if (result) break;
            if (browser.exitCode !== null) throw new Error(`Chrome exited during audio capture: ${browserLog}`);
            await delay(50);
        }
        if (!result) throw new Error(`Chrome did not finish the audio test: ${browserLog}`);
        if (result.error) throw new Error(result.error);
        if (result.warning) throw new Error(`Unexpected audio warning: ${result.warning}`);
        if (result.maxLength >= 900) throw new Error(`Encoded Opus frame was too large: ${result.maxLength}`);
        return { ...result, frame: Buffer.from(result.frame, 'base64') };
    } finally {
        socket?.terminate();
        if (browser && browser.exitCode === null && browser.signalCode === null) {
            browser.kill('SIGTERM');
            await once(browser, 'exit');
        }
        await new Promise((resolve) => app.close(resolve));
        await rm(directory, { recursive: true, force: true });
    }
}
