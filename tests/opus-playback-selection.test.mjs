import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';

const temporary = await mkdtemp(join(tmpdir(), 'chatter-opus-'));
for (const name of ['audio-output', 'ptt-audio']) {
    const source = await readFile(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8');
    const compiled = stripTypeScriptTypes(source, { mode: 'transform' })
        .replace("from './audio-output.js'", "from './audio-output.mjs'");
    await writeFile(join(temporary, `${name}.mjs`), compiled);
}
const { PttAudioEngine } = await import(pathToFileURL(join(temporary, 'ptt-audio.mjs')));
after(async () => { await rm(temporary, { recursive: true, force: true }); });

async function withAudioEnvironment(Decoder, run) {
    const saved = {
        window: globalThis.window,
        AudioContext: globalThis.AudioContext,
        AudioWorkletNode: globalThis.AudioWorkletNode,
        mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    };
    const messages = [];
    const warnings = [];
    const callbacks = {
        onAudioFrame() {},
        onAudioPacketReceived() {},
        onAudioActivity() {},
        onWarning(message) { warnings.push(message); }
    };
    const track = { addEventListener() {}, stop() {}, getSettings() { return {}; } };
    try {
        globalThis.window = { isSecureContext: true, AudioDecoder: Decoder, EncodedAudioChunk: class {
            constructor(init) { Object.assign(this, init); }
        } };
        globalThis.AudioContext = class {
            state = 'running';
            destination = {};
            audioWorklet = { addModule: async () => {} };
            async resume() {}
            async close() { this.state = 'closed'; }
            createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        };
        globalThis.AudioWorkletNode = class {
            port = { postMessage(message) { messages.push(message); } };
            connect() {}
            disconnect() {}
        };
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) }
        });
        await run({ callbacks, messages, warnings });
    } finally {
        globalThis.window = saved.window;
        globalThis.AudioContext = saved.AudioContext;
        globalThis.AudioWorkletNode = saved.AudioWorkletNode;
        if (saved.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', saved.mediaDevices);
        else delete navigator.mediaDevices;
    }
}

function opusPacket() {
    return new Uint8Array([0x10, 0, 1, 65, 0, 0, 0, 3, 1, 2, 3]).buffer;
}

test('native Opus takes priority and sends decoded samples to playback', async () => {
    let fallbackCalls = 0;
    let decodeCalls = 0;
    let frameClosed = false;
    class Decoder {
        state = 'unconfigured';
        static async isConfigSupported() { return { supported: true }; }
        constructor(init) { this.output = init.output; }
        configure() { this.state = 'configured'; }
        decode(chunk) {
            decodeCalls++;
            assert.deepEqual([...new Uint8Array(chunk.data)], [1, 2, 3]);
            this.output({
                numberOfFrames: 960, numberOfChannels: 1, sampleRate: 48000,
                copyTo(samples) { samples.fill(0.25); },
                close() { frameClosed = true; }
            });
        }
        close() { this.state = 'closed'; }
    }
    await withAudioEnvironment(Decoder, async ({ callbacks, messages, warnings }) => {
        const engine = await PttAudioEngine.create('', callbacks, undefined, async () => {
            fallbackCalls++;
            throw new Error('fallback must not start');
        });
        engine.receiveMeshRelayPacket(opusPacket());
        assert.equal(fallbackCalls, 0);
        assert.equal(decodeCalls, 1);
        assert.equal(frameClosed, true);
        assert.equal(messages.find((message) => message.type === 'playback').samples.length, 640);
        assert.deepEqual(warnings, []);
        engine.close();
    });
});

test('the bundled decoder is used and closed when native Opus is unsupported', async () => {
    class UnsupportedDecoder {
        static async isConfigSupported() { return { supported: false }; }
    }
    let closed = false;
    await withAudioEnvironment(UnsupportedDecoder, async ({ callbacks, messages, warnings }) => {
        const engine = await PttAudioEngine.create('', callbacks, undefined, async () => ({
            decode(frame) {
                assert.deepEqual([...frame], [1, 2, 3]);
                return { samples: new Float32Array(960).fill(0.25), sampleRate: 48000 };
            },
            close() { closed = true; }
        }));
        engine.receiveMeshRelayPacket(opusPacket());
        assert.equal(messages.find((message) => message.type === 'playback').samples.length, 640);
        assert.deepEqual(warnings, []);
        engine.close();
        assert.equal(closed, true);
    });
});

test('a blocked fallback reports an audio warning when an Opus packet arrives', async () => {
    await withAudioEnvironment(undefined, async ({ callbacks, warnings }) => {
        const engine = await PttAudioEngine.create('', callbacks, undefined, async () => {
            throw new Error('WebAssembly blocked');
        });
        engine.receiveMeshRelayPacket(opusPacket());
        assert.match(warnings[0], /cannot decode incoming MeshRelay Opus/);
        engine.close();
    });
});
