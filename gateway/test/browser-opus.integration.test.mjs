import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { captureBrowserOpus } from './fixtures/browser-opus-capture.mjs';

test('a real browser captures and decodes compact account Opus audio', {
    skip: !process.env.CHATTER_BROWSER_BINARY && 'Set CHATTER_BROWSER_BINARY to a Chromium executable',
    timeout: 45000
}, async () => {
    const result = await captureBrowserOpus(process.env.CHATTER_BROWSER_BINARY);
    assert.equal(result.frame[0], 0x10);
    assert.ok(result.count > 0 && result.decoded > 0);
    assert.ok(result.maxLength < 900);
});

test('a password account stays connected while the browser enables the microphone', {
    skip: !process.env.CHATTER_BROWSER_BINARY && 'Set CHATTER_BROWSER_BINARY to a Chromium executable',
    timeout: 45000
}, async () => {
    const result = await captureBrowserOpus(process.env.CHATTER_BROWSER_BINARY, true);
    assert.equal(result.connected, true);
    assert.equal(result.codec, 0x10);
    assert.ok(result.frames >= 5);
});
