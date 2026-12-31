import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const directory = await mkdtemp(join(tmpdir(), 'chatter-account-opus-'));
for (const name of ['audio-output', 'ptt-audio']) {
    const source = await readFile(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8');
    const compiled = stripTypeScriptTypes(source, { mode: 'transform' })
        .replace("from './audio-output.js'", "from './audio-output.mjs'");
    await writeFile(join(directory, `${name}.mjs`), compiled);
}
const { PttAudioEngine } = await import(pathToFileURL(join(directory, 'ptt-audio.mjs')));
after(async () => { await rm(directory, { recursive: true, force: true }); });

async function withAudioEnvironment({ supported = true, failEncode = false }, run) {
    const saved = {
        window: globalThis.window, AudioContext: globalThis.AudioContext, AudioWorkletNode: globalThis.AudioWorkletNode,
        mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    };
    const encoders = [];
    const frames = [];
    const warnings = [];
    const worklets = [];
    let audioDataClosed = 0;
    let microphoneStopped = 0;
    class FakeEncoder {
        state = 'unconfigured';
        constructor(callbacks) { this.callbacks = callbacks; encoders.push(this); }
        static async isConfigSupported() { return { supported }; }
        configure(config) { this.config = config; this.state = 'configured'; }
        encode(data) {
            assert.equal(data.sampleRate, 16000);
            assert.equal(data.numberOfFrames, 320);
            assert.equal(data.data.length, 320);
            if (failEncode) throw new Error('fake encoder failure');
        }
        emit(payload) {
            this.callbacks.output({ byteLength: payload.length, copyTo(output) { output.set(payload); } });
        }
        close() { this.state = 'closed'; }
    }
    class FakeAudioData {
        constructor(init) { Object.assign(this, init); }
        close() { audioDataClosed += 1; }
    }
    const track = { addEventListener() {}, stop() { microphoneStopped += 1; }, getSettings() { return {}; } };
    try {
        globalThis.window = { isSecureContext: true, AudioEncoder: FakeEncoder, AudioData: FakeAudioData };
        globalThis.AudioContext = class {
            state = 'running'; destination = {}; audioWorklet = { addModule: async () => {} };
            async resume() {} async close() { this.state = 'closed'; }
            createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        };
        globalThis.AudioWorkletNode = class {
            constructor() { worklets.push(this); }
            port = { postMessage() {} };
            connect() {} disconnect() {}
        };
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) }
        });
        const engine = await PttAudioEngine.create('', {
            onAudioFrame: (frame) => frames.push(frame), onAudioActivity() {}, onAudioPacketReceived() {},
            onWarning: (message) => warnings.push(message)
        });
        const capture = () => worklets[0].port.onmessage({ data: {
            type: 'capture-frame', sampleRate: 48000, samples: new Float32Array(960).fill(0.1)
        } });
        await run({ engine, encoders, frames, warnings, capture, audioDataClosed: () => audioDataClosed });
        engine.close();
        assert.equal(microphoneStopped, 1);
    } finally {
        globalThis.window = saved.window;
        globalThis.AudioContext = saved.AudioContext;
        globalThis.AudioWorkletNode = saved.AudioWorkletNode;
        if (saved.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', saved.mediaDevices);
        else delete navigator.mediaDevices;
    }
}

test('account capture sends small Opus frames and drops output after PTT release', async () => {
    await withAudioEnvironment({}, async ({ engine, encoders, frames, warnings, capture, audioDataClosed }) => {
        capture();
        assert.equal(encoders.length, 0);
        engine.setCaptureEnabled(true);
        assert.equal(encoders[0].config.codec, 'opus');
        assert.equal(encoders[0].config.opus.frameDuration, 20000);
        capture();
        assert.equal(audioDataClosed(), 1);
        encoders[0].emit(Uint8Array.from([1, 2, 3]));
        assert.deepEqual([...frames[0]], [0x10, 1, 2, 3]);
        engine.setCaptureEnabled(false);
        assert.equal(encoders[0].state, 'closed');
        engine.setCaptureEnabled(true);
        encoders[0].emit(Uint8Array.from([4, 5]));
        assert.equal(frames.length, 1, 'Old encoder output must not leak into a later PTT burst');
        capture();
        encoders[1].emit(Uint8Array.from([6]));
        assert.deepEqual([...frames[1]], [0x10, 6]);
        assert.deepEqual(warnings, []);
    });
});

test('account capture keeps PCM support when Opus encoding is unavailable', async () => {
    await withAudioEnvironment({ supported: false }, async ({ engine, encoders, frames, capture }) => {
        engine.setCaptureEnabled(true);
        capture();
        assert.equal(encoders.length, 0);
        assert.equal(frames[0].length, 1281);
        assert.equal(frames[0][0], 0x00);
    });
});

test('an Opus encoding failure falls back to PCM without leaving the microphone active', async () => {
    await withAudioEnvironment({ failEncode: true }, async ({ engine, encoders, frames, warnings, capture, audioDataClosed }) => {
        engine.setCaptureEnabled(true);
        capture();
        assert.equal(audioDataClosed(), 1);
        assert.equal(encoders[0].state, 'closed');
        assert.equal(frames[0][0], 0x00);
        assert.equal(frames[0].length, 1281);
        assert.match(warnings[0], /PCM/);
        engine.setCaptureEnabled(false);
        capture();
        assert.equal(frames.length, 1);
    });
});
