import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = stripTypeScriptTypes(readFileSync(new URL('../lib/chatter-session.ts', import.meta.url), 'utf8'), { mode: 'transform' })
    .replace(/^import .*;\n/gm, '')
    .replace(/^export /gm, '');
const expose = `
    return {
        handleGatewayMessage,
        prepare(testSocket) {
            socket = testSocket;
            sessionResumeIntent.value = { type: 'connect' };
            currentChannel.value = 3;
            authenticated.value = true;
        },
        resumeIntent: () => sessionResumeIntent.value,
        restoreChannel: () => channelToRestoreAfterCallsignChange,
        state: () => ({ authenticated: authenticated.value, status: status.value })
    };
`;
const ref = (value) => ({ value });
const computed = (getter) => ({ get value() { return getter(); } });
const fakeWindow = { localStorage: { getItem: () => null }, setTimeout, clearTimeout };
const createSession = new Function('ref', 'computed', 'isMobileApp', 'window', 'document', source + expose);

test('CloudTAK session rejection prevents automatic voice reconnection', () => {
    const session = createSession(ref, computed, () => false, fakeWindow, { hidden: false });
    let closed = false;
    session.prepare({ close: () => { closed = true; } });
    session.handleGatewayMessage({ data: JSON.stringify({
        type: 'session-error', cloudTakSessionError: true, message: 'CloudTAK sign-in expired.'
    }) });
    assert.equal(session.resumeIntent(), undefined);
    assert.equal(session.restoreChannel(), undefined);
    assert.equal(session.state().authenticated, false);
    assert.equal(session.state().status, 'CloudTAK sign-in expired.');
    assert.equal(closed, true);
});

test('a temporary voice error retains reconnect intent', () => {
    const session = createSession(ref, computed, () => false, fakeWindow, { hidden: false });
    session.prepare({ close() {} });
    session.handleGatewayMessage({ data: JSON.stringify({ type: 'session-error', message: 'Voice unavailable.' }) });
    assert.deepEqual(session.resumeIntent(), { type: 'connect' });
    assert.equal(session.restoreChannel(), 3);
});
