import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { AudioOutputRouter } from '../lib/audio-output.ts';

const originalMediaElement = globalThis.HTMLMediaElement;
const originalDocument = globalThis.document;
afterEach(() => {
    globalThis.HTMLMediaElement = originalMediaElement;
    globalThis.document = originalDocument;
});

function fixture({ playFails = false, direct = false } = {}) {
    const defaultDestination = { name: 'default' };
    const sink = { name: 'media', stream: { getTracks: () => [{ stop() { sink.stopped = true; } }] } };
    const connections = new Set([defaultDestination]);
    const processor = {
        connect(node) { connections.add(node); },
        disconnect(node) { connections.delete(node); }
    };
    const element = {
        srcObject: null,
        paused: false,
        setAttribute() {},
        async setSinkId(id) {
            if (id === 'denied') throw new DOMException('Not allowed', 'NotAllowedError');
            this.sinkId = id;
        },
        async play() { if (playFails) throw new Error('play blocked'); },
        pause() { this.paused = true; }
    };
    globalThis.HTMLMediaElement = class {};
    globalThis.HTMLMediaElement.prototype.setSinkId = element.setSinkId;
    globalThis.document = { createElement: (tag) => { assert.equal(tag, 'audio'); return element; } };
    const context = { destination: defaultDestination, createMediaStreamDestination: () => sink };
    if (direct) context.setSinkId = async (id) => { if (id === 'denied') throw new Error('denied'); context.sinkId = id; };
    return { router: new AudioOutputRouter(context, processor), context, processor, sink, element, connections, defaultDestination };
}

test('uses the Web Audio sink directly and preserves the existing graph', async () => {
    const f = fixture({ direct: true });
    assert.equal(f.router.supported, true);
    await f.router.select('headset');
    assert.equal(f.context.sinkId, 'headset');
    assert.deepEqual([...f.connections], [f.defaultDestination]);
    await assert.rejects(f.router.select('denied'));
    assert.equal(f.context.sinkId, 'headset');
    await f.router.select('');
    assert.equal(f.context.sinkId, '');
});

test('routes through a media element when only element sink selection is available', async () => {
    const f = fixture();
    await f.router.select('headset');
    assert.equal(f.element.sinkId, 'headset');
    assert.deepEqual([...f.connections], [f.sink]);
    await assert.rejects(f.router.select('denied'));
    assert.equal(f.element.sinkId, 'headset');
    assert.deepEqual([...f.connections], [f.sink]);
    await f.router.select('speaker');
    assert.equal(f.element.sinkId, 'speaker');
    await f.router.select('');
    assert.deepEqual([...f.connections], [f.defaultDestination]);
    assert.equal(f.sink.stopped, true);
    assert.equal(f.element.srcObject, null);
});

test('keeps default playback connected if the media element cannot play', async () => {
    const f = fixture({ playFails: true });
    await assert.rejects(f.router.select('headset'), /play blocked/);
    assert.deepEqual([...f.connections], [f.defaultDestination]);
    assert.equal(f.element.paused, true);
    assert.equal(f.sink.stopped, true);
});

test('falls back to system routing if neither API exists', async () => {
    const f = fixture();
    delete globalThis.HTMLMediaElement.prototype.setSinkId;
    assert.equal(f.router.supported, false);
    await f.router.select('');
    await assert.rejects(f.router.select('headset'), /system audio output/);
    assert.deepEqual([...f.connections], [f.defaultDestination]);
});

test('cleans up a pending media switch if the engine closes', async () => {
    const f = fixture();
    let resumePlayback;
    let startedPlayback;
    const started = new Promise((resolve) => { startedPlayback = resolve; });
    f.element.play = () => {
        startedPlayback();
        return new Promise((resolve) => { resumePlayback = resolve; });
    };
    const pending = f.router.select('headset');
    await started;
    f.router.close();
    resumePlayback();
    await assert.rejects(pending, /no longer active/);
    assert.equal(f.sink.stopped, true);
    assert.deepEqual([...f.connections], [f.defaultDestination]);
});
