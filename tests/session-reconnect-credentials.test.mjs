import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = stripTypeScriptTypes(readFileSync(new URL('../lib/chatter-session.ts', import.meta.url), 'utf8'), { mode: 'transform' })
    .replace(/^import .*;\n/gm, '')
    .replace(/^export /gm, '');
const expose = `
    return {
        prepareTransmitting(engine) {
            audioEngine = engine;
            authenticated.value = true;
            microphoneEnabled.value = true;
            pttHeld.value = true;
            floorGranted.value = true;
        },
        receive: reply => handleGatewayMessage({ data: JSON.stringify(reply) }),
        async connect(type, hasDevice, engine) {
            deviceAvailable.value = hasDevice;
            nativeSessionId = hasDevice ? undefined : 'test-pending-session';
            callsign.value = 'fixture';
            callsignSentForConnection = 'fixture';
            await openGatewayConnection(type, 'fixture', type === 'connect' && !hasDevice
                ? { nativeSessionId } : { eventId: 'fixture-event' }, 'Connecting');
            socket.emit('open');
            socket.emit('message', { data: JSON.stringify({ type: 'authenticated', callsign: 'fixture', guest: type === 'guest-connect' }) });
            currentChannel.value = 0;
            if (type === 'guest-connect') guestAudioEngine = engine;
            else audioEngine = engine;
            microphoneEnabled.value = true;
            socket.emit('close');
        },
        state: () => ({
            authenticated: authenticated.value, microphoneEnabled: microphoneEnabled.value,
            resumeIntent: sessionResumeIntent.value, status: status.value,
            floorGranted: floorGranted.value, pttHeld: pttHeld.value, floorStatus: floorStatus.value
        })
    };
`;
const ref = (value) => ({ value });
const computed = (getter) => ({ get value() { return getter(); } });

class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    listeners = new Map();
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    emit(type, event = {}) { this.listeners.get(type)?.(event); }
    send() {}
    close() { this.readyState = 3; }
}

function fixture() {
    const scheduled = [];
    const fakeWindow = {
        localStorage: { getItem: () => null },
        setTimeout: (callback, timeout) => { scheduled.push({ callback, timeout }); return scheduled.length; },
        clearTimeout() {}
    };
    const make = new Function('ref', 'computed', 'isMobileApp', 'window', 'document', 'WebSocket',
        'readCloudTAKToken', 'cloudTAKOrigin', source + expose);
    const session = make(ref, computed, () => false, fakeWindow, { hidden: false }, FakeSocket,
        async () => 'fixture-cloudtak-token', async () => 'https://map.example.test');
    let closed = 0;
    const engine = { setCaptureEnabled() {}, setPlaybackMuted() {}, close() { closed += 1; } };
    return { session, engine, scheduled, closed: () => closed };
}

test('session-only account disconnect stops the microphone and asks for sign-in', async () => {
    const f = fixture();
    await f.session.connect('connect', false, f.engine);
    assert.equal(f.closed(), 1);
    assert.equal(f.session.state().microphoneEnabled, false);
    assert.equal(f.session.state().resumeIntent, undefined);
    assert.match(f.session.state().status, /sign in/i);
    assert.equal(f.scheduled.length, 0);
});

test('saved accounts keep audio ready and schedule automatic reconnect', async () => {
    const f = fixture();
    await f.session.connect('connect', true, f.engine);
    assert.equal(f.closed(), 0);
    assert.equal(f.session.state().microphoneEnabled, true);
    assert.deepEqual(f.session.state().resumeIntent, { type: 'connect' });
    assert.equal(f.scheduled.length, 1);
});

test('guest sessions can still schedule automatic reconnect', async () => {
    const f = fixture();
    await f.session.connect('guest-connect', false, f.engine);
    assert.equal(f.closed(), 0);
    assert.equal(f.session.state().microphoneEnabled, true);
    assert.deepEqual(f.session.state().resumeIntent, { type: 'guest-connect', eventId: 'fixture-event' });
    assert.equal(f.scheduled.length, 1);
});

test('losing the MeshRelay floor stops capture and clears the transmitting state', () => {
    const f = fixture();
    const captures = [];
    f.engine.setCaptureEnabled = (enabled) => captures.push(enabled);
    f.session.prepareTransmitting(f.engine);
    f.session.receive({ type: 'floor-state', channel: 0, holder: '' });
    f.session.receive({ type: 'floor-error', message: 'MeshRelay released the channel.' });
    assert.equal(f.session.state().floorGranted, false);
    assert.equal(f.session.state().pttHeld, false);
    assert.match(f.session.state().floorStatus, /released the channel/);
    assert.deepEqual(captures, [false]);
});
