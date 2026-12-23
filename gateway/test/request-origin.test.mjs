import test from 'node:test';
import assert from 'node:assert/strict';

import { isSameCloudTakOrigin } from '../request-origin.mjs';

function request(headers) {
    return { headers };
}

test('uses the configured exact HTTPS origin when one is pinned', () => {
    const configured = 'https://map.example.org';
    assert.equal(isSameCloudTakOrigin(request({ origin: configured }), configured), true);
    assert.equal(isSameCloudTakOrigin(request({ origin: 'https://evil.example.org' }), configured), false);
    assert.equal(isSameCloudTakOrigin(request({ origin: `${configured}/path` }), configured), false);
});

test('derives an exact HTTPS origin from the reverse proxy headers when unpinned', () => {
    const headers = {
        origin: 'https://map.example.org',
        host: 'map.example.org',
        'x-forwarded-proto': 'https'
    };
    assert.equal(isSameCloudTakOrigin(request(headers)), true);
    assert.equal(isSameCloudTakOrigin(request({ ...headers, origin: 'https://other.example.org' })), false);
    assert.equal(isSameCloudTakOrigin(request({ ...headers, 'x-forwarded-proto': 'http' })), false);
    assert.equal(isSameCloudTakOrigin(request({ ...headers, 'sec-fetch-site': 'cross-site' })), false);
    assert.equal(isSameCloudTakOrigin(request({ origin: headers.origin, host: headers.host })), false);
});

test('normalizes a forwarded host origin without accepting a different port', () => {
    const base = {
        origin: 'https://map.example.org:8443',
        host: 'map.example.org:8443',
        'x-forwarded-proto': 'https'
    };
    assert.equal(isSameCloudTakOrigin(request(base)), true);
    assert.equal(isSameCloudTakOrigin(request({ ...base, origin: 'https://map.example.org' })), false);
});
