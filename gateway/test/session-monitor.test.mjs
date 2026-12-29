import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorCloudTakSession } from '../session-monitor.mjs';

function fixture(verify) {
    let tick;
    let cancelled = false;
    let invalid = 0;
    const stop = monitorCloudTakSession({
        verify, token: 'test-token', username: 'alice', onInvalid: () => { invalid++; },
        schedule: (callback, delay) => { assert.equal(delay, 60000); tick = callback; return 1; },
        cancel: (timer) => { assert.equal(timer, 1); cancelled = true; }
    });
    return { tick: () => tick(), stop, invalid: () => invalid, cancelled: () => cancelled };
}

test('monitor closes on revoked session or a changed identity', async () => {
    const revoked = fixture(async () => { throw Object.assign(new Error('expired'), { status: 401 }); });
    await revoked.tick();
    assert.equal(revoked.invalid(), 1);
    revoked.stop();
    assert.equal(revoked.cancelled(), true);
    await revoked.tick();
    assert.equal(revoked.invalid(), 1);

    const switched = fixture(async () => ({ cloudTakUsername: 'bob' }));
    await switched.tick();
    assert.equal(switched.invalid(), 1);
    switched.stop();
});

test('monitor accepts the same identity and retries a temporary CloudTAK failure', async () => {
    let count = 0;
    const current = fixture(async () => {
        if (++count === 1) throw Object.assign(new Error('unavailable'), { status: 503 });
        return { cloudTakUsername: 'alice' };
    });
    await current.tick();
    await current.tick();
    assert.equal(count, 2);
    assert.equal(current.invalid(), 0);
    current.stop();
});

test('stopping while a check is pending prevents a late invalidation', async () => {
    let complete;
    const current = fixture(() => new Promise((resolve) => { complete = resolve; }));
    const pending = current.tick();
    current.stop();
    complete({ cloudTakUsername: 'bob' });
    await pending;
    assert.equal(current.invalid(), 0);
});
