import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const temporary = await mkdtemp(join(tmpdir(), 'chatter-audio-engines-'));
for (const name of ['audio-output', 'ptt-audio', 'guest-audio']) {
    const source = await readFile(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8');
    const compiled = stripTypeScriptTypes(source, { mode: 'transform' })
        .replace("from './audio-output.js'", "from './audio-output.mjs'");
    await writeFile(join(temporary, `${name}.mjs`), compiled);
}
const { PttAudioEngine } = await import(pathToFileURL(join(temporary, 'ptt-audio.mjs')));
const { GuestAudioEngine } = await import(pathToFileURL(join(temporary, 'guest-audio.mjs')));

class Codec {
    state = 'unconfigured';
    static async isConfigSupported() { return { supported: true }; }
    configure() { this.state = 'configured'; }
    close() { this.state = 'closed'; }
}

test('account and guest engines both apply output selection and stop their microphone', async () => {
    const saved = {
        window: globalThis.window,
        AudioContext: globalThis.AudioContext,
        AudioWorkletNode: globalThis.AudioWorkletNode,
        mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    };
    const contexts = [];
    let stopped = 0;
    try {
        globalThis.window = {
            isSecureContext: true,
            AudioEncoder: Codec,
            AudioDecoder: Codec,
            AudioData: class {},
            EncodedAudioChunk: class {}
        };
        globalThis.AudioContext = class {
            constructor() { contexts.push(this); }
            state = 'running';
            destination = {};
            audioWorklet = { addModule: async () => {} };
            async resume() {}
            async close() { this.state = 'closed'; }
            async setSinkId(id) { this.sink = id; }
            createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        };
        globalThis.AudioWorkletNode = class {
            port = { postMessage() {} };
            connect() {}
            disconnect() {}
        };
        const track = { addEventListener() {}, stop() { stopped++; }, getSettings() { return { deviceId: 'mic' }; } };
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) }
        });
        const callbacks = { onAudioFrame() {}, onAudioActivity() {}, onAudioPacketReceived() {}, onWarning() {} };
        const account = await PttAudioEngine.create('', callbacks);
        const guest = await GuestAudioEngine.create('', callbacks);
        assert.equal(account.outputSelectionSupported, true);
        assert.equal(guest.outputSelectionSupported, true);
        await account.setOutputDevice('account-headset');
        await guest.setOutputDevice('guest-speaker');
        assert.equal(contexts[0].sink, 'account-headset');
        assert.equal(contexts[1].sink, 'guest-speaker');
        account.close();
        guest.close();
        assert.equal(stopped, 2);
    } finally {
        globalThis.window = saved.window;
        globalThis.AudioContext = saved.AudioContext;
        globalThis.AudioWorkletNode = saved.AudioWorkletNode;
        if (saved.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', saved.mediaDevices);
        else delete navigator.mediaDevices;
        await rm(temporary, { recursive: true, force: true });
    }
});
