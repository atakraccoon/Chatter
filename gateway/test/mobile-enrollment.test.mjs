import test from 'node:test';
import assert from 'node:assert/strict';
import { MobileEnrollments } from '../mobile-enrollment.mjs';

test('mobile enrollment requires both the browser ticket and the original app identity', () => {
    const enrollments = new MobileEnrollments();
    const url = 'https://meshrelay.example.org/enroll';
    const { attemptId, ticket } = enrollments.start('user-a', url, 'gateway-binding');
    const code = { agency: 'Test', username: 'mesh-user', credential: 'one-time-code' };

    assert.equal(enrollments.enrollmentUrl(attemptId), undefined);
    assert.equal(enrollments.enrollmentUrl(ticket), url);
    assert.deepEqual(enrollments.claim(attemptId, 'user-a', 'gateway-binding'), { status: 'pending' });
    assert.equal(enrollments.complete(ticket, code), true);
    assert.equal(enrollments.complete(ticket, code), false);
    assert.deepEqual(enrollments.claim(attemptId, 'user-b', 'gateway-binding'), { status: 'expired' });
    assert.deepEqual(enrollments.claim(attemptId, 'user-a', 'changed-gateway'), { status: 'expired' });
    assert.deepEqual(enrollments.claim(attemptId, 'user-a', 'gateway-binding'), { status: 'complete', code });
    assert.deepEqual(enrollments.claim(attemptId, 'user-a', 'gateway-binding'), { status: 'expired' });
});

test('starting a fresh enrollment invalidates the old browser ticket', () => {
    const enrollments = new MobileEnrollments();
    const url = 'https://meshrelay.example.org/enroll';
    const a = enrollments.start('user-a', url, '');
    const b = enrollments.start('user-b', url, '');
    const next = enrollments.start('user-a', url, '');

    assert.equal(enrollments.enrollmentUrl(a.ticket), undefined);
    assert.equal(enrollments.enrollmentUrl(b.ticket), url);
    assert.equal(enrollments.enrollmentUrl(next.ticket), url);
});
