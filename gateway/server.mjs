/* global Buffer, process */

import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { cloudTakMobileOrigin, isSameCloudTakOrigin, mobileHttpRoute } from './request-origin.mjs';
import { MobileEnrollments } from './mobile-enrollment.mjs';
import { monitorCloudTakSession } from './session-monitor.mjs';
import {
    authenticate,
    createAudioPacket,
    createFloorRequestPacket,
    createHeartbeatPacket,
    createJoinPacket,
    parseAudioPacket,
    parseChannelNames,
    parseFloorPacket,
    parseServerNotice,
    validateCallsign
} from './mrs1.mjs';

const port = Number(process.env.CHATTER_GATEWAY_PORT || 8080);
const allowedOrigin = process.env.CHATTER_ALLOWED_ORIGIN || '';
const cloudTakApiOrigin = process.env.CLOUDTAK_API_ORIGIN || allowedOrigin;
const dataDirectory = process.env.CHATTER_DATA_DIR || '/data';
const configPath = `${dataDirectory}/chatter-config.json`;
const cookieKeyPath = `${dataDirectory}/device-cookie-key`;
const loginPath = '/chatter/ws';
const mobileLoginPath = '/chatter/mobile/ws';
const legacyDeviceCookieName = 'chatter_device';
const deviceCookieNamePrefix = 'chatter_device_';
const enrollmentCookieNamePrefix = 'chatter_enrollment_';
const enrollmentStateLifetime = 10 * 60;
const deviceCookieMaxAge = 60 * 60 * 24 * 30;
const nativeLoginWindowMs = 10 * 60 * 1000;
const nativeLoginFailureLimit = 8;
const maxConcurrentHttpSignIns = 32;
const maxPendingNativeSessions = 256;
const maxWebSocketConnections = Number(process.env.CHATTER_MAX_WEBSOCKETS || 256);
const pendingNativeSessions = new Map();
const nativeLoginFailures = new Map();
const mobileEnrollments = new MobileEnrollments();
let runtimeConfig;
let deviceCookieKey;
let deviceCookieEncryptionKey;
let deviceCookieBindingKey;
let activeHttpSignIns = 0;
const gatewayFileUrl = new URL('.', import.meta.url);
const enrollCompleteScript = readFileSync(new URL('enroll-complete.js', gatewayFileUrl), 'utf8');
const audioWorkletScript = readFileSync(new URL('ptt-audio-worklet.js', gatewayFileUrl), 'utf8');

function isExactHttpsOrigin(value) {
    if (typeof value !== 'string') return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:'
            && parsed.origin === value
            && parsed.username === ''
            && parsed.password === '';
    } catch {
        return false;
    }
}
if (allowedOrigin && !isExactHttpsOrigin(allowedOrigin)) {
    throw new Error('CHATTER_ALLOWED_ORIGIN must be the exact HTTPS CloudTAK origin');
}
if (!cloudTakApiOrigin) {
    throw new Error('Set CLOUDTAK_API_ORIGIN when CHATTER_ALLOWED_ORIGIN is not pinned');
}
try {
    const apiOrigin = new URL(cloudTakApiOrigin);
    if ((apiOrigin.protocol !== 'https:' && apiOrigin.protocol !== 'http:')
        || apiOrigin.origin !== cloudTakApiOrigin
        || apiOrigin.username
        || apiOrigin.password) {
        throw new Error();
    }
} catch {
    throw new Error('CLOUDTAK_API_ORIGIN must be an exact HTTP or HTTPS origin');
}
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('CHATTER_GATEWAY_PORT must be a valid port number');
if (!Number.isInteger(maxWebSocketConnections) || maxWebSocketConnections < 1 || maxWebSocketConnections > 4096) {
    throw new Error('CHATTER_MAX_WEBSOCKETS must be an integer from 1 to 4096');
}

function normalizedEnrollUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const parsed = new URL(value.trim());
        if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password
            || parsed.pathname !== '/enroll' || parsed.search || parsed.hash) return '';
        return parsed.toString().replace(/\/$/u, '');
    } catch {
        return '';
    }
}

function normalizedMeshRelayHost(value) {
    if (typeof value !== 'string') return '';
    const raw = value.trim();
    if (!raw || raw.length > 253 || /[\s/\\?#@]/u.test(raw)) return '';
    try {
        const parsed = new URL(`https://${raw}`);
        if (!parsed.hostname || parsed.username || parsed.password || parsed.port
            || parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
        return parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
            ? parsed.hostname.slice(1, -1)
            : parsed.hostname;
    } catch {
        return '';
    }
}

function normalizedCallsignPrompt(value) {
    const prompt = typeof value === 'string' ? value.trim() : '';
    if (!prompt) return 'Callsign';
    if (prompt.length > 48 || hasControlCharacters(prompt)) return 'Callsign';
    return prompt;
}

function normalizedGuestEvent(value) {
    if (!value || typeof value !== 'object') return undefined;
    const label = typeof value.label === 'string' ? value.label.trim() : '';
    const inviteUrl = typeof value.url === 'string' ? value.url.trim() : '';
    if (!label || label.length > 80 || !inviteUrl || inviteUrl.length > 4096) return undefined;
    let parsed;
    try {
        parsed = new URL(inviteUrl);
    } catch {
        return undefined;
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password
        || parsed.pathname !== '/guest' || parsed.search || !/^[A-Za-z0-9_-]{20,256}$/u.test(parsed.hash.slice(1))) return undefined;
    const id = typeof value.id === 'string' && /^[a-f0-9]{16,32}$/u.test(value.id)
        ? value.id
        : randomBytes(10).toString('hex');
    return { id, label, url: parsed.toString() };
}

function hasControlCharacters(value) {
    for (const character of value) {
        const codePoint = character.codePointAt(0);
        if (codePoint <= 0x1f || codePoint === 0x7f) return true;
    }
    return false;
}

function initialConfig() {
    const enrollUrl = normalizedEnrollUrl(process.env.MESHRELAY_ENROLL_URL || '');
    const meshRelayHost = normalizedMeshRelayHost(process.env.MESHRELAY_HOST || '') || (() => {
        try { return normalizedMeshRelayHost(new URL(enrollUrl).hostname); } catch { return ''; }
    })();
    const fingerprint = /^[0-9a-f]{64}$/iu.test(process.env.MESHRELAY_SERVER_FINGERPRINT || '')
        ? process.env.MESHRELAY_SERVER_FINGERPRINT.toLowerCase()
        : '';
    const events = (process.env.CHATTER_GUEST_EVENTS || '').split('\n').map((line) => {
        const separator = line.indexOf('|');
        return separator < 1 ? undefined : normalizedGuestEvent({ label: line.slice(0, separator), url: line.slice(separator + 1) });
    }).filter(Boolean);
    const configuredPort = Number(process.env.MESHRELAY_PORT || 5000);
    return {
        meshRelayHost: typeof meshRelayHost === 'string' ? meshRelayHost.trim() : '',
        meshRelayPort: Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535 ? configuredPort : 5000,
        meshRelayServerFingerprint: fingerprint,
        meshRelayEnrollUrl: enrollUrl,
        callsignMode: process.env.CHATTER_CALLSIGN_MODE === 'user' ? 'user' : 'cloudtak',
        callsignPrompt: normalizedCallsignPrompt(process.env.CHATTER_CALLSIGN_PROMPT),
        methods: {
            native: process.env.CHATTER_ENABLE_NATIVE_LOGIN !== 'false',
            oidc: process.env.CHATTER_ENABLE_OIDC !== 'false',
            guest: process.env.CHATTER_ENABLE_GUESTS === 'true' || events.length > 0
        },
        guestEvents: events
    };
}

function validRuntimeConfig(value) {
    if (!value || typeof value !== 'object') return initialConfig();
    const host = normalizedMeshRelayHost(value.meshRelayHost);
    const meshRelayPort = Number(value.meshRelayPort);
    const events = Array.isArray(value.guestEvents)
        ? value.guestEvents.slice(0, 20).map(normalizedGuestEvent).filter(Boolean)
        : [];
    return {
        meshRelayHost: host,
        meshRelayPort: Number.isInteger(meshRelayPort) && meshRelayPort > 0 && meshRelayPort <= 65535 ? meshRelayPort : 5000,
        meshRelayServerFingerprint: /^[0-9a-f]{64}$/iu.test(value.meshRelayServerFingerprint || '')
            ? value.meshRelayServerFingerprint.toLowerCase()
            : '',
        meshRelayEnrollUrl: normalizedEnrollUrl(value.meshRelayEnrollUrl || ''),
        callsignMode: value.callsignMode === 'user' ? 'user' : 'cloudtak',
        callsignPrompt: normalizedCallsignPrompt(value.callsignPrompt),
        methods: {
            native: value.methods?.native === true,
            oidc: value.methods?.oidc === true,
            guest: value.methods?.guest === true && events.length > 0
        },
        guestEvents: events
    };
}

function loadPersistentConfig() {
    try {
        return validRuntimeConfig(JSON.parse(readFileSync(configPath, 'utf8')));
    } catch {
        return initialConfig();
    }
}

function persistConfig(next) {
    const temporaryPath = `${configPath}.tmp`;
    writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporaryPath, configPath);
}

function nativeLoginRemainingWait(cloudTakUsername) {
    const now = Date.now();
    const attempts = (nativeLoginFailures.get(cloudTakUsername) || []).filter((timestamp) => now - timestamp < nativeLoginWindowMs);
    if (attempts.length === 0) {
        nativeLoginFailures.delete(cloudTakUsername);
        return 0;
    }
    nativeLoginFailures.set(cloudTakUsername, attempts);
    if (attempts.length < nativeLoginFailureLimit) return 0;
    return Math.max(1, Math.ceil((nativeLoginWindowMs - (now - attempts[0])) / 1000));
}

function recordNativeLoginFailure(cloudTakUsername) {
    const now = Date.now();
    const attempts = (nativeLoginFailures.get(cloudTakUsername) || []).filter((timestamp) => now - timestamp < nativeLoginWindowMs);
    attempts.push(now);
    nativeLoginFailures.set(cloudTakUsername, attempts);
}

function configureCookieKeys() {
    mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
    const configuredKey = process.env.CHATTER_DEVICE_COOKIE_KEY || '';
    let keyHex = configuredKey;
    if (!keyHex) {
        try { keyHex = readFileSync(cookieKeyPath, 'utf8').trim(); } catch { keyHex = ''; }
    }
    if (!/^[0-9a-f]{64}$/iu.test(keyHex)) {
        if (configuredKey) throw new Error('CHATTER_DEVICE_COOKIE_KEY must be 64 hex characters generated with openssl rand -hex 32');
        keyHex = randomBytes(32).toString('hex');
        writeFileSync(cookieKeyPath, `${keyHex}\n`, { mode: 0o600 });
    }
    deviceCookieKey = Buffer.from(keyHex, 'hex');
    deviceCookieEncryptionKey = createHmac('sha256', deviceCookieKey).update('cloudtak-chatter/device-encryption', 'utf8').digest();
    deviceCookieBindingKey = createHmac('sha256', deviceCookieKey).update('cloudtak-chatter/user-binding', 'utf8').digest();
}

configureCookieKeys();
runtimeConfig = loadPersistentConfig();
if (!runtimeConfig.meshRelayHost && runtimeConfig.meshRelayEnrollUrl) {
    try { runtimeConfig.meshRelayHost = normalizedMeshRelayHost(new URL(runtimeConfig.meshRelayEnrollUrl).hostname); } catch { runtimeConfig.meshRelayHost = ''; }
}

const enrollCompleteHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>Connect MeshRelay to Chatter</title>
<script src="/chatter/enroll-complete.js" defer></script>
</head>
<body>
<main><h1>Connecting MeshRelay to Chatter</h1><p id="handoff-status" role="status" aria-live="polite">Checking the one-time enrollment code…</p></main>
</body>
</html>`;
const enrollMobileHtml = enrollCompleteHtml.replace(
    '<body>',
    '<body data-chatter-mobile-launch>'
);

function sendJson(response, status, value, extraHeaders = {}) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...extraHeaders
    });
    response.end(JSON.stringify(value));
}

function reserveHttpSignIn(response) {
    if (activeHttpSignIns >= maxConcurrentHttpSignIns) {
        sendJson(response, 429, { message: 'Chatter is handling too many sign-ins. Try again shortly.' }, { 'retry-after': '5' });
        return undefined;
    }
    activeHttpSignIns += 1;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        activeHttpSignIns -= 1;
    };
}

function cookieValue(header, name) {
    for (const part of (header || '').split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
    }
    return '';
}

function hasCookieValue(header, name) {
    for (const part of (header || '').split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
        if (part.slice(separator + 1).trim()) return true;
    }
    return false;
}

function deviceCookieName(cloudTakUsername) {
    const binding = createHmac('sha256', deviceCookieBindingKey)
        .update(cloudTakUsername, 'utf8')
        .digest('hex');
    return `${deviceCookieNamePrefix}${binding}`;
}

function encryptDeviceCookie(device) {
    const cookieName = deviceCookieName(device.cloudTakUsername);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deviceCookieEncryptionKey, iv);
    cipher.setAAD(Buffer.from(cookieName, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(device), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

function decryptDeviceCookie(cookieHeader, cloudTakUsername) {
    return decryptDevice(cookieValue(cookieHeader, deviceCookieName(cloudTakUsername)), cloudTakUsername, false);
}

function decryptDevice(encoded, cloudTakUsername, mobile) {
    const cookieName = deviceCookieName(cloudTakUsername);
    if (typeof encoded !== 'string' || !encoded || encoded.length > 2048) return undefined;
    try {
        const bytes = Buffer.from(encoded, 'base64url');
        if (bytes.length < 30) return undefined;
        const iv = bytes.subarray(0, 12);
        const tag = bytes.subarray(12, 28);
        const decipher = createDecipheriv('aes-256-gcm', deviceCookieEncryptionKey, iv, { authTagLength: 16 });
        decipher.setAAD(Buffer.from(cookieName, 'utf8'));
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        const device = JSON.parse(plaintext.toString('utf8'));
        if (device?.cloudTakUsername !== cloudTakUsername
            || typeof device?.agency !== 'string'
            || typeof device?.username !== 'string'
            || typeof device?.credential !== 'string'
            || (device?.authMethod !== 'oidc' && device?.authMethod !== 'native')
            || (mobile ? device.transport !== 'mobile' || !(device.expiresAt > Date.now()) : device.transport !== undefined)
            || device?.meshRelayHost !== runtimeConfig.meshRelayHost
            || device?.meshRelayPort !== runtimeConfig.meshRelayPort
            || device?.meshRelayFingerprint !== runtimeConfig.meshRelayServerFingerprint
            || !/^[0-9a-f]{64}$/iu.test(device.credential)) return undefined;
        return device;
    } catch {
        return undefined;
    }
}

function sendSavedDevice(response, device, mobile, cookies = []) {
    if (mobile) {
        sendJson(response, 200, {
            status: 'ready',
            deviceAvailable: true,
            agency: device.agency,
            username: device.username,
            deviceToken: encryptDeviceCookie({ ...device, transport: 'mobile', expiresAt: Date.now() + deviceCookieMaxAge * 1000 })
        });
        return;
    }
    sendJson(response, 200, {
        status: 'ready',
        deviceAvailable: true,
        agency: device.agency,
        username: device.username
    }, {
        'set-cookie': [setDeviceCookieHeader(device.cloudTakUsername, device), ...cookies]
    });
}

async function readJsonBody(request, limit = 4096) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > limit) throw new Error('Request body is too large');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function setDeviceCookieHeader(cloudTakUsername, device) {
    const name = deviceCookieName(cloudTakUsername);
    return `${name}=${encryptDeviceCookie(device)}; Path=/chatter; Max-Age=${deviceCookieMaxAge}; HttpOnly; Secure; SameSite=Strict`;
}

function clearDeviceCookieHeader(cloudTakUsername) {
    const name = deviceCookieName(cloudTakUsername);
    return `${name}=; Path=/chatter; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

function clearLegacyDeviceCookieHeader() {
    return `${legacyDeviceCookieName}=; Path=/chatter; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

function clearLegacyCookieHeaders() {
    // Older gateway releases may have issued the shared cookie at either path.
    return [
        clearLegacyDeviceCookieHeader(),
        `${legacyDeviceCookieName}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`
    ];
}

function enrollmentCookieName(attemptId) {
    const binding = createHmac('sha256', deviceCookieBindingKey)
        .update(attemptId, 'utf8')
        .digest('hex');
    return `${enrollmentCookieNamePrefix}${binding}`;
}

function encryptEnrollmentState(state, cookieName) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deviceCookieEncryptionKey, iv);
    cipher.setAAD(Buffer.from(cookieName, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

function decryptEnrollmentState(cookieHeader, attemptId) {
    const cookieName = enrollmentCookieName(attemptId);
    const encoded = cookieValue(cookieHeader, cookieName);
    if (!encoded || encoded.length > 1024) return undefined;
    try {
        const bytes = Buffer.from(encoded, 'base64url');
        if (bytes.length < 30) return undefined;
        const decipher = createDecipheriv('aes-256-gcm', deviceCookieEncryptionKey, bytes.subarray(0, 12), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(cookieName, 'utf8'));
        decipher.setAuthTag(bytes.subarray(12, 28));
        const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        const state = JSON.parse(plaintext.toString('utf8'));
        if (typeof state?.cloudTakUsername !== 'string'
            || typeof state?.attemptId !== 'string'
            || !/^[A-Za-z0-9_-]{20,64}$/u.test(state.attemptId)
            || !Number.isInteger(state.expiresAt)
            || state.expiresAt <= Date.now()) return undefined;
        return state;
    } catch {
        return undefined;
    }
}

function enrollmentCookieHeader(state) {
    const name = enrollmentCookieName(state.attemptId);
    return `${name}=${encryptEnrollmentState(state, name)}; Path=/chatter; Max-Age=${enrollmentStateLifetime}; HttpOnly; Secure; SameSite=Strict`;
}

function clearEnrollmentCookieHeader(attemptId) {
    const name = enrollmentCookieName(attemptId);
    return `${name}=; Path=/chatter; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

function clearLegacyEnrollmentCookieHeader() {
    return 'chatter_enrollment_state=; Path=/chatter; Max-Age=0; HttpOnly; Secure; SameSite=Lax';
}

class CloudTakSessionError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

async function verifyCloudTakSession(token) {
    if (typeof token !== 'string' || token.length < 16 || token.length > 8192 || hasControlCharacters(token)) {
        throw new CloudTakSessionError(401, 'Sign in to CloudTAK again before using Chatter.');
    }
    let response;
    try {
        response = await fetch(new URL('/api/profile', cloudTakApiOrigin), {
            method: 'GET',
            headers: {
                accept: 'application/json',
                authorization: `Bearer ${token}`
            },
            redirect: 'error',
            signal: AbortSignal.timeout(5000)
        });
    } catch {
        throw new CloudTakSessionError(503, 'CloudTAK could not verify your session. Check the gateway connection and try again.');
    }
    if (response.status === 401 || response.status === 403) {
        throw new CloudTakSessionError(401, 'Your CloudTAK session expired. Sign in to CloudTAK again.');
    }
    if (!response.ok) {
        throw new CloudTakSessionError(503, 'CloudTAK could not verify your session. Try again in a moment.');
    }
    let profile;
    try {
        const contentLength = Number(response.headers.get('content-length') || 0);
        if (contentLength > 16384) throw new Error('Profile response is too large');
        const text = await response.text();
        if (Buffer.byteLength(text, 'utf8') > 16384) throw new Error('Profile response is too large');
        profile = JSON.parse(text);
    } catch {
        throw new CloudTakSessionError(503, 'CloudTAK returned an unreadable identity response.');
    }
    const cloudTakUsername = profile?.username;
    if (typeof cloudTakUsername !== 'string' || !cloudTakUsername || cloudTakUsername.length > 256 || hasControlCharacters(cloudTakUsername)) {
        throw new CloudTakSessionError(401, 'CloudTAK did not return an active user identity. Sign in again.');
    }
    const rawCallsign = typeof profile?.tak_callsign === 'string'
        ? profile.tak_callsign
        : typeof profile?.callsign === 'string' ? profile.callsign : '';
    const cloudTakCallsign = rawCallsign.trim();
    return {
        cloudTakUsername,
        cloudTakCallsign: cloudTakCallsign.length <= 64 && !hasControlCharacters(cloudTakCallsign) ? cloudTakCallsign : '',
        systemAdmin: profile?.system_admin === true || profile?.system_admin === 1 || profile?.system_admin === 'true'
            || profile?.isSystemAdmin === true || profile?.is_system_admin === true
    };
}

function resolveSessionCallsign(cloudTakUser, enteredCallsign) {
    const selectedCallsign = runtimeConfig.callsignMode === 'cloudtak'
        ? cloudTakUser.cloudTakCallsign
        : enteredCallsign;
    if (!selectedCallsign) {
        throw new Error(runtimeConfig.callsignMode === 'cloudtak'
            ? 'Set a CloudTAK callsign in CloudTAK Settings before connecting to MeshRelay.'
            : `Enter a ${runtimeConfig.callsignPrompt.toLowerCase()} before connecting to MeshRelay.`);
    }
    try {
        return validateCallsign(selectedCallsign);
    } catch {
        throw new Error(runtimeConfig.callsignMode === 'cloudtak'
            ? 'The CloudTAK callsign is invalid for MeshRelay. Update it in CloudTAK Settings.'
            : `The ${runtimeConfig.callsignPrompt.toLowerCase()} is invalid for MeshRelay.`);
    }
}

function cloudTakTokenFromRequest(request) {
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' ? /^Bearer ([^\s]+)$/u.exec(authorization) : undefined;
    if (!match) throw new CloudTakSessionError(401, 'Sign in to CloudTAK before using Chatter.');
    return match[1];
}

async function cloudTakUsernameFromRequest(request) {
    return (await verifyCloudTakSession(cloudTakTokenFromRequest(request))).cloudTakUsername;
}

async function cloudTakUserFromRequest(request) {
    return verifyCloudTakSession(cloudTakTokenFromRequest(request));
}

function sendCloudTakError(response, error, fallback) {
    const status = error instanceof CloudTakSessionError ? error.status : 503;
    const message = error instanceof CloudTakSessionError
        ? error.message
        : fallback;
    sendJson(response, status, { message });
}

function meshRelayConfigured() {
    return Boolean(runtimeConfig.meshRelayHost && /^[0-9a-f]{64}$/iu.test(runtimeConfig.meshRelayServerFingerprint));
}

function enabledMethods() {
    return {
        native: runtimeConfig.methods.native && meshRelayConfigured(),
        oidc: runtimeConfig.methods.oidc && meshRelayConfigured() && Boolean(runtimeConfig.meshRelayEnrollUrl),
        guest: runtimeConfig.methods.guest && runtimeConfig.guestEvents.length > 0
    };
}

function publicConfig(savedDevice, legacyDeviceNeedsReenrollment, systemAdmin) {
    const savedMethodEnabled = savedDevice && enabledMethods()[savedDevice.authMethod] === true;
    return {
        configured: meshRelayConfigured(),
        gatewayProtocol: 'chatter-runtime/1',
        capabilities: ['manual-enrollment-v1'],
        methods: enabledMethods(),
        callsignMode: runtimeConfig.callsignMode,
        callsignPrompt: runtimeConfig.callsignPrompt,
        meshRelayEnrollUrl: enabledMethods().oidc ? runtimeConfig.meshRelayEnrollUrl : '',
        guestEvents: enabledMethods().guest
            ? runtimeConfig.guestEvents.map(({ id, label }) => ({ id, label }))
            : [],
        systemAdmin,
        deviceAvailable: Boolean(savedMethodEnabled),
        legacyDeviceNeedsReenrollment: !savedMethodEnabled && legacyDeviceNeedsReenrollment,
        agency: savedMethodEnabled ? savedDevice.agency : undefined,
        username: savedMethodEnabled ? savedDevice.username : undefined
    };
}

function adminConfigPayload() {
    return {
        meshRelayHost: runtimeConfig.meshRelayHost,
        meshRelayPort: runtimeConfig.meshRelayPort,
        meshRelayServerFingerprint: runtimeConfig.meshRelayServerFingerprint,
        meshRelayEnrollUrl: runtimeConfig.meshRelayEnrollUrl,
        callsignMode: runtimeConfig.callsignMode,
        callsignPrompt: runtimeConfig.callsignPrompt,
        methods: { ...runtimeConfig.methods },
        guestEvents: runtimeConfig.guestEvents.map((event) => ({ ...event }))
    };
}

function requireSameOriginJson(request, response, errorMessage, mobile = false) {
    if (!(mobile ? cloudTakMobileOrigin(request) : isSameCloudTakOrigin(request, allowedOrigin))) {
        sendJson(response, 403, { message: errorMessage });
        return false;
    }
    if (String(request.headers['content-type'] || '').toLowerCase().split(';', 1)[0].trim() !== 'application/json') {
        sendJson(response, 415, { message: 'Send Chatter settings as JSON.' });
        return false;
    }
    return true;
}

function meshRelayBinding() {
    return {
        meshRelayHost: runtimeConfig.meshRelayHost,
        meshRelayPort: runtimeConfig.meshRelayPort,
        meshRelayFingerprint: runtimeConfig.meshRelayServerFingerprint
    };
}

function enrollmentBinding() {
    return JSON.stringify([runtimeConfig.meshRelayEnrollUrl, meshRelayBinding()]);
}

async function requireSystemAdmin(request, response) {
    const user = await cloudTakUserFromRequest(request);
    if (!user.systemAdmin) {
        sendJson(response, 403, { message: 'Only a CloudTAK system administrator can change Chatter settings.' });
        return undefined;
    }
    return user;
}

function parseAdminConfig(body) {
    const rawHost = typeof body?.meshRelayHost === 'string' ? body.meshRelayHost.trim() : '';
    let host = rawHost ? normalizedMeshRelayHost(rawHost) : '';
    if (rawHost && !host) throw new Error('Enter a MeshRelay host name only, without a scheme, port, or path.');
    const meshRelayPort = Number(body?.meshRelayPort || 5000);
    if (!Number.isInteger(meshRelayPort) || meshRelayPort < 1 || meshRelayPort > 65535) throw new Error('MeshRelay port must be between 1 and 65535.');
    const rawFingerprint = typeof body?.meshRelayServerFingerprint === 'string'
        ? body.meshRelayServerFingerprint.replace(/\s+/gu, '').toLowerCase()
        : '';
    if (rawFingerprint && !/^[0-9a-f]{64}$/u.test(rawFingerprint)) throw new Error('MeshRelay server fingerprint must be 64 hexadecimal characters.');
    const meshRelayEnrollUrl = normalizedEnrollUrl(body?.meshRelayEnrollUrl || '');
    if (body?.meshRelayEnrollUrl && !meshRelayEnrollUrl) throw new Error('Use the HTTPS MeshRelay /enroll URL with no query or fragment.');
    const eventInputs = Array.isArray(body?.guestEvents) ? body.guestEvents : [];
    if (eventInputs.length > 20) throw new Error('Chatter supports up to 20 guest events.');
    const guestEvents = eventInputs.map((input) => {
        const existing = runtimeConfig.guestEvents.find((event) => event.id === input?.id);
        const normalized = normalizedGuestEvent({ ...input, id: existing?.id || input?.id });
        if (!normalized) throw new Error('Each guest event needs a name and an HTTPS MeshRelay guest invite URL ending in /guest#TOKEN.');
        return normalized;
    });
    const ids = new Set(guestEvents.map((event) => event.id));
    if (ids.size !== guestEvents.length) throw new Error('Guest event entries must have unique IDs. Remove the duplicate and save again.');
    const methods = {
        native: body?.methods?.native === true,
        oidc: body?.methods?.oidc === true,
        guest: body?.methods?.guest === true && guestEvents.length > 0
    };
    const callsignMode = body?.callsignMode === 'user' ? 'user' : body?.callsignMode === 'cloudtak' || body?.callsignMode === undefined ? 'cloudtak' : '';
    if (!callsignMode) throw new Error('Choose whether Chatter uses the CloudTAK callsign or a user-entered callsign.');
    const callsignPrompt = typeof body?.callsignPrompt === 'string' ? body.callsignPrompt.trim() : '';
    if (callsignPrompt.length > 48 || hasControlCharacters(callsignPrompt)) {
        throw new Error('The callsign prompt must be 48 characters or fewer and contain no line breaks or control characters.');
    }
    if (!host && meshRelayEnrollUrl) host = normalizedMeshRelayHost(new URL(meshRelayEnrollUrl).hostname);
    // Existing installations can contain an enabled flag with no enrollment
    // URL. The runtime UI hides this setting, so preserve the inert value while
    // allowing unrelated settings to be saved. Do not allow a disabled or
    // previously configured method to be newly changed into that state.
    const preservingIncompleteOidc = methods.oidc && !meshRelayEnrollUrl
        && runtimeConfig.methods.oidc === true && !runtimeConfig.meshRelayEnrollUrl;
    if (methods.oidc && !meshRelayEnrollUrl && !preservingIncompleteOidc) {
        throw new Error('Add the MeshRelay /enroll URL before enabling organization sign-in.');
    }
    if ((methods.native || (methods.oidc && meshRelayEnrollUrl)) && (!host || !rawFingerprint)) {
        throw new Error('Add the MeshRelay UDP host and its pinned fingerprint before enabling account sign-in.');
    }
    return {
        meshRelayHost: host,
        meshRelayPort,
        meshRelayServerFingerprint: rawFingerprint,
        meshRelayEnrollUrl,
        callsignMode,
        callsignPrompt: normalizedCallsignPrompt(callsignPrompt),
        methods,
        guestEvents
    };
}

const http = createServer((request, response) => {
    const mobile = request.url?.startsWith('/chatter/mobile/') === true;
    let route = request.url;
    if (mobile) {
        const access = mobileHttpRoute(route);
        const origin = cloudTakMobileOrigin(request);
        if (!access || !origin) {
            sendJson(response, access ? 403 : 404, { message: 'This Chatter route is reserved for the CloudTAK mobile app.' });
            return;
        }
        response.setHeader('access-control-allow-origin', origin);
        response.setHeader('vary', 'Origin');
        if (request.method === 'OPTIONS') {
            response.writeHead(204, {
                'access-control-allow-methods': access.methods.join(', '),
                'access-control-allow-headers': 'Authorization, Content-Type, X-Chatter-Device',
                'access-control-max-age': '600'
            });
            response.end();
            return;
        }
        if (!access.methods.includes(request.method)) {
            sendJson(response, 405, { message: 'Method not allowed.' });
            return;
        }
        route = access.url;
    }

    if (request.method === 'GET' && (route === '/healthz' || route === '/chatter/healthz')) {
        if (route === '/chatter/healthz') {
            sendJson(response, 200, { status: 'ready' });
            return;
        }
        const methods = enabledMethods();
        sendJson(response, 200, {
            status: 'ready',
            voiceAvailable: methods.native || methods.oidc || methods.guest,
            methods
        });
        return;
    }
    if (request.method === 'GET' && route === '/chatter/ptt-audio-worklet.js') {
        response.writeHead(200, {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'no-cache',
            'content-security-policy': "default-src 'none'",
            'x-content-type-options': 'nosniff'
        });
        response.end(audioWorkletScript);
        return;
    }
    if (request.method === 'GET' && route === '/chatter/config') {
        void (async () => {
            try {
                const user = await cloudTakUserFromRequest(request);
                const cloudTakUsername = user.cloudTakUsername;
                const savedDevice = mobile
                    ? decryptDevice(request.headers['x-chatter-device'], cloudTakUsername, true)
                    : decryptDeviceCookie(request.headers.cookie, cloudTakUsername);
                const legacyDeviceNeedsReenrollment = !mobile && hasCookieValue(request.headers.cookie, legacyDeviceCookieName);
                const headers = mobile ? {} : { 'set-cookie': [...clearLegacyCookieHeaders(), clearLegacyEnrollmentCookieHeader()] };
                sendJson(response, 200, {
                    ...publicConfig(savedDevice, legacyDeviceNeedsReenrollment, user.systemAdmin),
                    ...(mobile ? { cloudTakUsername, cloudTakCallsign: user.cloudTakCallsign } : {})
                }, headers);
            } catch (error) {
                sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
            }
        })();
        return;
    }
    if (request.method === 'GET' && route === '/chatter/admin/config') {
        void (async () => {
            try {
                await requireSystemAdmin(request, response);
                if (response.headersSent) return;
                sendJson(response, 200, adminConfigPayload());
            } catch (error) {
                sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK administrator session.');
            }
        })();
        return;
    }
    if (request.method === 'PUT' && route === '/chatter/admin/config') {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Update Chatter settings from CloudTAK.', mobile)) return;
            try {
                await requireSystemAdmin(request, response);
                if (response.headersSent) return;
                const body = await readJsonBody(request, 131072);
                const next = parseAdminConfig(body);
                persistConfig(next);
                runtimeConfig = next;
                sendJson(response, 200, {
                    status: 'saved',
                    methods: enabledMethods(),
                    guestEvents: next.guestEvents.map(({ id, label }) => ({ id, label }))
                });
            } catch (error) {
                if (error instanceof CloudTakSessionError) {
                    sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK administrator session.');
                } else {
                    sendJson(response, 400, { message: error instanceof Error ? error.message : 'Chatter settings could not be saved.' });
                }
            }
        })();
        return;
    }
    if (request.method === 'GET' && (route === '/chatter/enroll/complete' || route === '/chatter/enroll/mobile')) {
        response.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
            'cross-origin-opener-policy': 'same-origin',
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY'
        });
        response.end(route === '/chatter/enroll/mobile' ? enrollMobileHtml : enrollCompleteHtml);
        return;
    }
    if (request.method === 'GET' && route === '/chatter/enroll-complete.js') {
        response.writeHead(200, {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'",
            'x-content-type-options': 'nosniff'
        });
        response.end(enrollCompleteScript);
        return;
    }
    if (request.method === 'POST' && (route === '/chatter/enroll/mobile/start' || route === '/chatter/enroll/mobile/complete')) {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Continue MeshRelay enrollment from Chatter.')) return;
            try {
                const body = await readJsonBody(request);
                const enrollUrl = mobileEnrollments.enrollmentUrl(body?.ticket);
                if (!enrollUrl || !enabledMethods().oidc || enrollUrl !== runtimeConfig.meshRelayEnrollUrl) {
                    sendJson(response, 400, { message: 'The Chatter enrollment expired. Start again in CloudTAK.' });
                    return;
                }
                if (route === '/chatter/enroll/mobile/start') {
                    sendJson(response, 200, { enrollUrl });
                    return;
                }
                const { agency, username, credential } = body;
                if ([agency, username, credential].some((value) => typeof value !== 'string' || !value.trim()
                    || value.length > 256 || hasControlCharacters(value))) {
                    sendJson(response, 400, { message: 'MeshRelay did not return a valid one-time enrollment code.' });
                    return;
                }
                if (!mobileEnrollments.complete(body.ticket, { agency, username, credential })) {
                    sendJson(response, 400, { message: 'The Chatter enrollment expired. Start again in CloudTAK.' });
                    return;
                }
                sendJson(response, 200, { status: 'complete' });
            } catch {
                sendJson(response, 400, { message: 'Chatter could not complete this enrollment. Try again in CloudTAK.' });
            }
        })();
        return;
    }
    if (request.method === 'POST' && route === '/chatter/enrollment/start') {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Start the MeshRelay organization sign-in from Chatter.', mobile)) return;
            try {
                const body = await readJsonBody(request);
                if (mobile) {
                    const cloudTakUsername = await cloudTakUsernameFromRequest(request);
                    if (!enabledMethods().oidc) {
                        sendJson(response, 403, { message: 'MeshRelay organization sign-in is not enabled by your CloudTAK administrator.' });
                        return;
                    }
                    const attempt = mobileEnrollments.start(cloudTakUsername, runtimeConfig.meshRelayEnrollUrl, enrollmentBinding());
                    if (!attempt) {
                        sendJson(response, 503, { message: 'Chatter has too many pending enrollments. Try again shortly.' });
                        return;
                    }
                    sendJson(response, 200, attempt);
                    return;
                }
                if (typeof body?.attemptId !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/u.test(body.attemptId)) {
                    sendJson(response, 400, { message: 'Chatter could not create a secure enrollment session. Try again.' });
                    return;
                }
                const cloudTakUsername = await cloudTakUsernameFromRequest(request);
                const state = {
                    cloudTakUsername,
                    attemptId: body.attemptId,
                    expiresAt: Date.now() + enrollmentStateLifetime * 1000
                };
                sendJson(response, 200, { attemptId: state.attemptId }, {
                    'set-cookie': enrollmentCookieHeader(state)
                });
            } catch (error) {
                sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
            }
        })();
        return;
    }
    if (request.method === 'POST' && route === '/chatter/device/claim') {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Start the MeshRelay organization sign-in from Chatter.', mobile)) return;
            const releaseSignIn = reserveHttpSignIn(response);
            if (!releaseSignIn) return;
            let authenticatedSession;
            try {
                const cloudTakUsername = await cloudTakUsernameFromRequest(request);
                const body = await readJsonBody(request);
                if (typeof body?.attemptId !== 'string' || !/^[A-Za-z0-9_-]{20,64}$/u.test(body.attemptId)) {
                    throw new Error('This MeshRelay enrollment expired. Start again from Chatter.');
                }
                if (!enabledMethods().oidc) throw new Error('MeshRelay organization sign-in is not enabled by your CloudTAK administrator.');
                let code = body;
                if (mobile) {
                    const result = mobileEnrollments.claim(body.attemptId, cloudTakUsername, enrollmentBinding());
                    if (result.status === 'pending') {
                        sendJson(response, 202, { status: 'pending' });
                        return;
                    }
                    if (result.status !== 'complete') throw new Error('This MeshRelay enrollment expired. Start again from Chatter.');
                    code = result.code;
                } else {
                    const enrollmentState = decryptEnrollmentState(request.headers.cookie, body.attemptId);
                    if (!enrollmentState || enrollmentState.cloudTakUsername !== cloudTakUsername
                        || enrollmentState.attemptId !== body.attemptId) {
                        throw new Error('This MeshRelay enrollment expired or belongs to another CloudTAK sign-in. Start again from Chatter.');
                    }
                }
                const binding = meshRelayBinding();
                const result = await authenticate({
                    host: binding.meshRelayHost,
                    port: binding.meshRelayPort,
                    serverFingerprint: binding.meshRelayFingerprint,
                    agency: code?.agency,
                    username: code?.username,
                    credential: code?.credential
                });
                authenticatedSession = result.session;
                if (!result.deviceKey) {
                    throw new Error('MeshRelay did not return a new device key. Use the code from its self-enrollment page.');
                }
                const device = {
                    cloudTakUsername,
                    agency: code.agency,
                    username: code.username,
                    credential: result.deviceKey,
                    ...binding,
                    authMethod: 'oidc'
                };
                await authenticatedSession.close();
                authenticatedSession = undefined;
                sendSavedDevice(response, device, mobile, [
                    ...clearLegacyCookieHeaders(),
                    clearEnrollmentCookieHeader(body.attemptId),
                    clearLegacyEnrollmentCookieHeader()
                ]);
            } catch (error) {
                if (authenticatedSession) await authenticatedSession.close();
                if (error instanceof CloudTakSessionError) {
                    sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
                } else {
                    sendJson(response, 401, {
                        message: error instanceof Error ? error.message : 'MeshRelay enrollment could not be completed.'
                    });
                }
            } finally {
                releaseSignIn();
            }
        })();
        return;
    }
    if (request.method === 'POST' && route === '/chatter/device/enroll-code') {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Enter your MeshRelay enrollment code in Chatter.', mobile)) return;
            const releaseSignIn = reserveHttpSignIn(response);
            if (!releaseSignIn) return;
            let authenticatedSession;
            let cloudTakUsername;
            try {
                cloudTakUsername = await cloudTakUsernameFromRequest(request);
                const waitSeconds = nativeLoginRemainingWait(cloudTakUsername);
                if (waitSeconds > 0) {
                    sendJson(response, 429, { message: `Too many MeshRelay sign-in attempts. Wait ${waitSeconds} seconds and try again.` }, {
                        'retry-after': String(waitSeconds)
                    });
                    return;
                }
                if (!enabledMethods().oidc) {
                    sendJson(response, 403, { message: 'Organization sign-in is not enabled by your CloudTAK administrator.' });
                    return;
                }
                const body = await readJsonBody(request, 4096);
                const agency = typeof body?.agency === 'string' ? body.agency.trim() : '';
                const username = typeof body?.username === 'string' ? body.username.trim() : '';
                const credential = typeof body?.code === 'string' ? body.code.trim() : '';
                if ([agency, username, credential].some((value) => !value || value.length > 256 || hasControlCharacters(value))) {
                    throw new Error('Enter the agency, username, and one-time code shown by MeshRelay.');
                }
                const binding = meshRelayBinding();
                const result = await authenticate({
                    host: binding.meshRelayHost,
                    port: binding.meshRelayPort,
                    serverFingerprint: binding.meshRelayFingerprint,
                    agency,
                    username,
                    credential
                });
                authenticatedSession = result.session;
                if (!result.deviceKey) throw new Error('MeshRelay did not return a device key. Request a new one-time code.');
                nativeLoginFailures.delete(cloudTakUsername);
                await authenticatedSession.close();
                authenticatedSession = undefined;
                sendSavedDevice(response, {
                    cloudTakUsername,
                    agency,
                    username,
                    credential: result.deviceKey,
                    ...binding,
                    authMethod: 'oidc'
                }, mobile, clearLegacyCookieHeaders());
            } catch (error) {
                if (authenticatedSession) await authenticatedSession.close();
                if (cloudTakUsername && !(error instanceof CloudTakSessionError)) recordNativeLoginFailure(cloudTakUsername);
                if (error instanceof CloudTakSessionError) sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
                else sendJson(response, 401, { message: error instanceof Error ? error.message : 'MeshRelay enrollment failed.' });
            } finally {
                releaseSignIn();
            }
        })();
        return;
    }
    if (request.method === 'POST' && route === '/chatter/device/login') {
        void (async () => {
            if (!requireSameOriginJson(request, response, 'Sign in from the Chatter panel.', mobile)) return;
            const releaseSignIn = reserveHttpSignIn(response);
            if (!releaseSignIn) return;
            let authenticatedSession;
            let cloudTakUsername;
            try {
                cloudTakUsername = await cloudTakUsernameFromRequest(request);
                const waitSeconds = nativeLoginRemainingWait(cloudTakUsername);
                if (waitSeconds > 0) {
                    sendJson(response, 429, { message: `Too many MeshRelay sign-in attempts. Wait ${waitSeconds} seconds and try again.` }, {
                        'retry-after': String(waitSeconds)
                    });
                    return;
                }
                const body = await readJsonBody(request, 4096);
                if (!enabledMethods().native) throw new Error('MeshRelay username and password sign-in is not enabled by your CloudTAK administrator.');
                if (typeof body?.password !== 'string' || body.password.length < 1 || Buffer.byteLength(body.password, 'utf8') > 1024) {
                    throw new Error('Enter your MeshRelay password.');
                }
                const binding = meshRelayBinding();
                const result = await authenticate({
                    host: binding.meshRelayHost,
                    port: binding.meshRelayPort,
                    serverFingerprint: binding.meshRelayFingerprint,
                    agency: body.agency,
                    username: body.username,
                    credential: body.password
                });
                nativeLoginFailures.delete(cloudTakUsername);
                authenticatedSession = result.session;
                if (result.deviceKey) {
                    const device = {
                        cloudTakUsername,
                        agency: typeof body.agency === 'string' ? body.agency.trim() : '',
                        username: typeof body.username === 'string' ? body.username.trim() : '',
                        credential: result.deviceKey,
                        ...binding,
                        authMethod: 'native'
                    };
                    await authenticatedSession.close();
                    authenticatedSession = undefined;
                    sendSavedDevice(response, device, mobile);
                    return;
                }
                if (pendingNativeSessions.size >= maxPendingNativeSessions) {
                    await authenticatedSession.close();
                    authenticatedSession = undefined;
                    sendJson(response, 503, { message: 'Chatter has too many pending sign-ins. Try again shortly.' }, { 'retry-after': '5' });
                    return;
                }
                const sessionId = randomUUID();
                pendingNativeSessions.set(sessionId, {
                    cloudTakUsername,
                    session: authenticatedSession,
                    agency: typeof body.agency === 'string' ? body.agency.trim() : '',
                    username: typeof body.username === 'string' ? body.username.trim() : '',
                    ...binding,
                    mobile,
                    authMethod: 'native',
                    expiresAt: Date.now() + 60_000
                });
                authenticatedSession = undefined;
                setTimeout(() => {
                    const pending = pendingNativeSessions.get(sessionId);
                    if (!pending) return;
                    pendingNativeSessions.delete(sessionId);
                    void pending.session.close();
                }, 60_000).unref?.();
                sendJson(response, 200, {
                    status: 'ready',
                    deviceAvailable: false,
                    sessionId,
                    agency: typeof body.agency === 'string' ? body.agency.trim() : '',
                    username: typeof body.username === 'string' ? body.username.trim() : ''
                });
            } catch (error) {
                if (authenticatedSession) await authenticatedSession.close();
                if (cloudTakUsername && !(error instanceof CloudTakSessionError)) recordNativeLoginFailure(cloudTakUsername);
                if (error instanceof CloudTakSessionError) sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
                else sendJson(response, 401, { message: error instanceof Error ? error.message : 'MeshRelay sign-in failed.' });
            } finally {
                releaseSignIn();
            }
        })();
        return;
    }
    if (request.method === 'POST' && route === '/chatter/device/logout') {
        if (!isSameCloudTakOrigin(request, allowedOrigin)) {
            sendJson(response, 403, { message: 'Sign-out request did not come from CloudTAK.' });
            return;
        }
        void (async () => {
            try {
                const cloudTakUsername = await cloudTakUsernameFromRequest(request);
                sendJson(response, 200, { status: 'signed-out' }, {
                    'set-cookie': [
                        clearDeviceCookieHeader(cloudTakUsername),
                        ...clearLegacyCookieHeaders(),
                        clearLegacyEnrollmentCookieHeader()
                    ]
                });
            } catch (error) {
                sendCloudTakError(response, error, 'Chatter could not verify your CloudTAK session.');
            }
        })();
        return;
    }
    response.writeHead(404, { 'cache-control': 'no-store' });
    response.end();
});

const webSockets = new WebSocketServer({
    noServer: true,
    maxPayload: 12288,
    perMessageDeflate: false
});

function guestString(packet, state) {
    if (state.offset + 2 > packet.length) throw new Error('short MeshRelay guest control string');
    const length = packet.readUInt16BE(state.offset);
    state.offset += 2;
    if (state.offset + length > packet.length) throw new Error('short MeshRelay guest control value');
    const value = packet.subarray(state.offset, state.offset + length).toString('utf8');
    state.offset += length;
    return value;
}

function parseGuestFloorPacket(packet) {
    if (packet.length < 5 || packet[0] < 0x21 || packet[0] > 0x25) return undefined;
    const channel = packet.readInt32BE(1);
    const state = { offset: 5 };
    try {
        if (packet[0] === 0x21) {
            const username = guestString(packet, state);
            if (state.offset + 3 > packet.length) return undefined;
            const duration = packet.readUInt16BE(state.offset);
            const queuePosition = packet[state.offset + 2];
            return { type: 'floor-granted', channel, username, duration, queuePosition };
        }
        if (packet[0] === 0x22) {
            if (state.offset + 2 > packet.length) return undefined;
            const reason = packet[state.offset];
            const queuePosition = packet[state.offset + 1];
            state.offset += 2;
            return { type: 'floor-denied', channel, reason, queuePosition, holder: guestString(packet, state) };
        }
        if (packet[0] === 0x23) {
            return { type: 'floor-preempted', channel, preemptedBy: guestString(packet, state) };
        }
        if (packet[0] === 0x24) return { type: 'floor-idle', channel };
        return { type: 'floor-taken', channel, username: guestString(packet, state) };
    } catch {
        return undefined;
    }
}

function guestNameMatches(value, expected) {
    return value === expected || value.replace(/ \(Guest\)$/u, '') === expected;
}

function guestAudioSender(packet) {
    if (packet.length < 9 || packet[0] !== 0xa0) return '';
    const senderLength = packet.readUInt16BE(5);
    if (7 + senderLength + 2 > packet.length) return '';
    return packet.subarray(7, 7 + senderLength).toString('utf8');
}

http.on('upgrade', (request, socket, head) => {
    const authorizedOrigin = request.url === mobileLoginPath
        ? cloudTakMobileOrigin(request)
        : request.url === loginPath && isSameCloudTakOrigin(request, allowedOrigin);
    if (!authorizedOrigin) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
    }
    // Count unauthenticated and authenticated sockets together so stalled
    // sign-ins cannot allocate an unbounded number of gateway sessions.
    if (webSockets.clients.size >= maxWebSocketConnections) {
        socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nRetry-After: 5\r\n\r\n');
        return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
        webSockets.emit('connection', webSocket, request);
    });
});

webSockets.on('connection', (webSocket, request) => {
    const mobile = request.url === mobileLoginPath;
    let handled = false;
    let gatewaySession;
    let guestSocket;
    let heartbeatTimer;
    let stopCloudTakMonitor;
    let joinTimer;
    let pendingChannel;
    let pendingChannelTimer;
    let guestSessionEnding = false;
    let currentChannel = 0;
    let availableChannels = [];
    let availableChannelIds = new Set();
    let sessionCallsign;
    let joinConfirmed = false;
    let pttHeld = false;
    let floorGranted = false;
    const observedPacketTypes = new Set();
    let inboundAudioSummaryLogged = false;
    let browserPongReceived = true;
    const browserHeartbeatTimer = setInterval(() => {
        if (webSocket.readyState !== WebSocket.OPEN) return;
        if (!browserPongReceived) {
            webSocket.terminate();
            return;
        }
        browserPongReceived = false;
        webSocket.ping();
    }, 25000);
    webSocket.on('pong', () => {
        browserPongReceived = true;
    });
    const timer = setTimeout(() => {
        if (!handled) webSocket.close(1008, 'Send a sign-in request first');
    }, 10000);
    const clearPendingChannel = () => {
        clearTimeout(pendingChannelTimer);
        pendingChannelTimer = undefined;
        pendingChannel = undefined;
    };
    const releaseFloor = (notify = false) => {
        const shouldRelease = pttHeld || floorGranted;
        pttHeld = false;
        floorGranted = false;
        if (guestSocket?.readyState === WebSocket.OPEN && shouldRelease) {
            guestSocket.send(JSON.stringify({ type: 'ptt', down: false }));
        }
        if (shouldRelease && gatewaySession && sessionCallsign && joinConfirmed) {
            void gatewaySession.send(createFloorRequestPacket(currentChannel, sessionCallsign, 0)).catch(() => {});
        }
        if (notify && webSocket.readyState === 1) webSocket.send(JSON.stringify({ type: 'floor-released' }));
    };
    const handleFloorIdle = (channel) => {
        const lostGrantedFloor = floorGranted;
        webSocket.send(JSON.stringify({ type: 'floor-state', channel, holder: '' }));
        if (lostGrantedFloor) {
            pttHeld = false;
            floorGranted = false;
            webSocket.send(JSON.stringify({
                type: 'floor-error',
                message: 'MeshRelay released the channel. Release push-to-talk and try again.'
            }));
        }
    };
    const handleClientMessage = (commandRaw, commandIsBinary) => {
        if (webSocket.readyState !== 1) return;
        if (commandIsBinary) {
            if (guestSocket) {
                const frame = Buffer.isBuffer(commandRaw) ? commandRaw : Buffer.from(commandRaw);
                if (guestSocket.readyState !== WebSocket.OPEN || !joinConfirmed || !pttHeld || !floorGranted
                    || frame.length < 2 || frame.length > 4001 || frame[0] !== 0xb0) return;
                guestSocket.send(frame, { binary: true });
                return;
            }
            if (!gatewaySession || !joinConfirmed || !pttHeld || !floorGranted || pendingChannel !== undefined) return;
            const frame = Buffer.isBuffer(commandRaw) ? commandRaw : Buffer.from(commandRaw);
            if (frame.length < 2 || frame.length > 4001 || (frame[0] !== 0x00 && frame[0] !== 0x10)) return;
            const audioData = frame.subarray(1);
            if (audioData.length > 4000 || (frame[0] === 0x00 && audioData.length % 2 !== 0)) return;
            void gatewaySession.send(createAudioPacket(sessionCallsign, frame[0], audioData)).catch(() => {
                releaseFloor();
                if (webSocket.readyState === 1) {
                    webSocket.send(JSON.stringify({ type: 'audio-error', message: 'Chatter could not send audio to MeshRelay.' }));
                }
            });
            return;
        }

        let command;
        try {
            command = JSON.parse(commandRaw.toString('utf8'));
        } catch {
            return;
        }
        if (!command || typeof command !== 'object') return;

        if (guestSocket) {
            if (command.type === 'ptt-down') {
                if (!joinConfirmed || guestSocket.readyState !== WebSocket.OPEN || pttHeld) return;
                pttHeld = true;
                floorGranted = false;
                webSocket.send(JSON.stringify({ type: 'floor-requesting', channel: currentChannel }));
                guestSocket.send(JSON.stringify({ type: 'ptt', down: true }));
                return;
            }
            if (command.type === 'ptt-up') {
                releaseFloor(true);
                return;
            }
            if (command.type === 'join-channel' && Number.isInteger(command.channel) && guestSocket.readyState === WebSocket.OPEN) {
                if (pttHeld || floorGranted) {
                    webSocket.send(JSON.stringify({ type: 'channel-error', message: 'Release push-to-talk before changing channels.' }));
                    return;
                }
                if (!availableChannelIds.has(command.channel)) {
                    webSocket.send(JSON.stringify({ type: 'channel-error', message: 'Choose a channel from the guest event channel list.' }));
                    return;
                }
                if (pendingChannel !== undefined) {
                    webSocket.send(JSON.stringify({ type: 'channel-error', message: 'A channel change is already in progress.' }));
                    return;
                }
                if (command.channel === currentChannel) return;
                pendingChannel = command.channel;
                webSocket.send(JSON.stringify({ type: 'channel-switching', channel: command.channel }));
                pendingChannelTimer = setTimeout(() => {
                    const requestedChannel = pendingChannel;
                    clearPendingChannel();
                    if (requestedChannel !== undefined && webSocket.readyState === WebSocket.OPEN) {
                        webSocket.send(JSON.stringify({ type: 'channel-error', channel: requestedChannel, message: 'MeshRelay did not confirm the channel change.' }));
                    }
                }, 5000);
                guestSocket.send(JSON.stringify({ type: 'channel', channel: command.channel }));
            }
            return;
        }

        if (command.type === 'ptt-down') {
            if (!gatewaySession || !joinConfirmed || pendingChannel !== undefined) {
                webSocket.send(JSON.stringify({ type: 'floor-error', message: 'Wait until MeshRelay has confirmed your channel.' }));
                return;
            }
            if (pttHeld) return;
            pttHeld = true;
            floorGranted = false;
            webSocket.send(JSON.stringify({ type: 'floor-requesting', channel: currentChannel }));
            void gatewaySession.send(createFloorRequestPacket(currentChannel, sessionCallsign, 3)).catch(() => {
                pttHeld = false;
                floorGranted = false;
                if (webSocket.readyState === 1) {
                    webSocket.send(JSON.stringify({ type: 'floor-error', message: 'Chatter could not request the MeshRelay floor.' }));
                }
            });
            return;
        }
        if (command.type === 'ptt-up') {
            releaseFloor(true);
            return;
        }
        if (command.type !== 'join-channel') return;
        if (!Number.isInteger(command.channel) || !availableChannelIds.has(command.channel)) {
            webSocket.send(JSON.stringify({
                type: 'channel-error',
                message: 'Choose a channel from the MeshRelay agency channel list.'
            }));
            return;
        }
        if (pttHeld || floorGranted) {
            webSocket.send(JSON.stringify({
                type: 'channel-error',
                message: 'Release push-to-talk before changing channels.'
            }));
            return;
        }
        if (pendingChannel !== undefined) {
            webSocket.send(JSON.stringify({
                type: 'channel-error',
                message: 'A channel change is already in progress.'
            }));
            return;
        }
        if (command.channel === currentChannel) {
            webSocket.send(JSON.stringify({
                type: 'channels',
                channels: availableChannels,
                currentChannel
            }));
            return;
        }

        pendingChannel = command.channel;
        webSocket.send(JSON.stringify({ type: 'channel-switching', channel: command.channel }));
        pendingChannelTimer = setTimeout(() => {
            const requestedChannel = pendingChannel;
            clearPendingChannel();
            if (requestedChannel !== undefined && webSocket.readyState === 1) {
                webSocket.send(JSON.stringify({
                    type: 'channel-error',
                    channel: requestedChannel,
                    message: 'MeshRelay did not confirm the channel change. Check the selected channel and try again.'
                }));
            }
        }, 5000);
        void gatewaySession.send(createJoinPacket(sessionCallsign, command.channel)).catch(() => {
            if (pendingChannel !== command.channel) return;
            clearPendingChannel();
            if (webSocket.readyState === 1) {
                webSocket.send(JSON.stringify({
                    type: 'channel-error',
                    channel: command.channel,
                    message: 'Chatter could not send the channel change to MeshRelay.'
                }));
            }
        });
    };
    const stopSession = () => {
        guestSessionEnding = true;
        stopCloudTakMonitor?.();
        stopCloudTakMonitor = undefined;
        clearInterval(heartbeatTimer);
        clearTimeout(joinTimer);
        clearPendingChannel();
        releaseFloor();
        const activeSession = gatewaySession;
        gatewaySession = undefined;
        if (activeSession) void activeSession.close();
        const activeGuestSocket = guestSocket;
        guestSocket = undefined;
        if (activeGuestSocket && activeGuestSocket.readyState < WebSocket.CLOSING) activeGuestSocket.close();
    };

    const startGuestSession = (guestEvent, guestName) => {
        guestSessionEnding = false;
        const invitation = new URL(guestEvent.url);
        const eventToken = invitation.hash.slice(1);
        sessionCallsign = guestName;
        guestSocket = new WebSocket(`wss://${invitation.host}/ws/guest`, {
            origin: invitation.origin,
            handshakeTimeout: 8000,
            maxPayload: 16384,
            perMessageDeflate: false
        });
        joinTimer = setTimeout(() => {
            if (!joinConfirmed && webSocket.readyState === WebSocket.OPEN) {
                webSocket.send(JSON.stringify({ type: 'login-error', message: 'MeshRelay did not finish joining this guest event. Check the event link and try again.' }));
                stopSession();
                webSocket.close(1011, 'Guest event join timed out');
            }
        }, 12000);
        guestSocket.on('open', () => {
            if (webSocket.readyState !== WebSocket.OPEN) {
                guestSocket?.close();
                return;
            }
            guestSocket.send(JSON.stringify({ type: 'join', token: eventToken, name: sessionCallsign }));
        });
        guestSocket.on('message', (raw, isBinary) => {
            if (webSocket.readyState !== WebSocket.OPEN) return;
            if (isBinary) {
                const packet = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
                const floor = parseGuestFloorPacket(packet);
                if (floor) {
                    if (floor.channel !== currentChannel) return;
                    if (floor.type === 'floor-granted') {
                        if (!guestNameMatches(floor.username, sessionCallsign)) return;
                        if (!pttHeld) {
                            guestSocket.send(JSON.stringify({ type: 'ptt', down: false }));
                            return;
                        }
                        if (floor.queuePosition > 0) {
                            webSocket.send(JSON.stringify({ type: 'floor-queued', channel: floor.channel, position: floor.queuePosition }));
                            return;
                        }
                        floorGranted = true;
                        webSocket.send(JSON.stringify({ type: 'floor-granted', channel: floor.channel }));
                        return;
                    }
                    if (floor.type === 'floor-denied') {
                        if (floor.queuePosition > 0 && pttHeld) {
                            webSocket.send(JSON.stringify({ type: 'floor-queued', channel: floor.channel, position: floor.queuePosition }));
                            return;
                        }
                        pttHeld = false;
                        floorGranted = false;
                        webSocket.send(JSON.stringify({ type: 'floor-denied', channel: floor.channel, reason: floor.reason, holder: floor.holder }));
                        return;
                    }
                    if (floor.type === 'floor-preempted') {
                        pttHeld = false;
                        floorGranted = false;
                        webSocket.send(JSON.stringify({ type: 'floor-preempted', channel: floor.channel, preemptedBy: floor.preemptedBy }));
                        return;
                    }
                    if (floor.type === 'floor-idle') {
                        handleFloorIdle(floor.channel);
                        return;
                    }
                    if (floor.type === 'floor-taken') {
                        webSocket.send(JSON.stringify({ type: 'floor-state', channel: floor.channel, holder: floor.username }));
                        return;
                    }
                }
                if (packet[0] === 0xa0 && !guestNameMatches(guestAudioSender(packet), sessionCallsign)) {
                    webSocket.send(packet, { binary: true });
                }
                return;
            }
            let message;
            try { message = JSON.parse(raw.toString('utf8')); } catch { return; }
            if (message.type === 'joined') {
                clearTimeout(joinTimer);
                joinTimer = undefined;
                const channels = Array.isArray(message.channels)
                    ? message.channels.map((channel) => ({ id: channel.channel, name: channel.name })).filter((channel) => Number.isInteger(channel.id))
                    : [];
                if (channels.length === 0) {
                    webSocket.send(JSON.stringify({ type: 'login-error', message: 'MeshRelay did not return channels for this guest event.' }));
                    stopSession();
                    return;
                }
                availableChannels = channels;
                availableChannelIds = new Set(channels.map((channel) => channel.id));
                currentChannel = availableChannelIds.has(message.channel) ? message.channel : channels[0].id;
                joinConfirmed = true;
                webSocket.send(JSON.stringify({
                    type: 'authenticated',
                    message: `Joined ${guestEvent.label} as a guest.`,
                    voiceAvailable: true,
                    callsign: sessionCallsign,
                    agency: guestEvent.label,
                    username: sessionCallsign,
                    guest: true
                }));
                webSocket.send(JSON.stringify({ type: 'channels', channels: availableChannels, currentChannel }));
                return;
            }
            if (message.type === 'tuned') {
                if (!availableChannelIds.has(message.channel)) return;
                if (pendingChannel !== undefined && pendingChannel !== message.channel) return;
                clearPendingChannel();
                currentChannel = message.channel;
                webSocket.send(JSON.stringify({ type: 'channels', channels: availableChannels, currentChannel }));
            } else if (message.type === 'refused') {
                if (pendingChannel !== undefined) {
                    const requestedChannel = pendingChannel;
                    clearPendingChannel();
                    webSocket.send(JSON.stringify({ type: 'channel-error', channel: requestedChannel, message: message.reason || 'MeshRelay refused that guest channel.' }));
                } else {
                    webSocket.send(JSON.stringify({ type: 'login-error', message: message.reason || 'MeshRelay refused this guest sign-in.' }));
                    stopSession();
                }
            } else if (message.type === 'error') {
                webSocket.send(JSON.stringify({ type: 'session-error', message: message.reason || 'The MeshRelay guest event ended.' }));
                stopSession();
            } else if (message.type === 'closed') {
                webSocket.send(JSON.stringify({ type: 'session-error', message: message.reason === 'ended' ? 'This MeshRelay guest event has ended.' : 'The MeshRelay guest session closed.' }));
                stopSession();
            }
        });
        guestSocket.on('error', () => {
            if (guestSessionEnding) return;
            guestSessionEnding = true;
            if (webSocket.readyState === WebSocket.OPEN) {
                webSocket.send(JSON.stringify({
                    type: joinConfirmed ? 'session-error' : 'login-error',
                    message: joinConfirmed ? 'The MeshRelay guest connection failed.' : 'Chatter could not reach this MeshRelay guest event.'
                }));
                stopSession();
            }
        });
        guestSocket.on('close', () => {
            if (guestSessionEnding) return;
            guestSessionEnding = true;
            if (webSocket.readyState === WebSocket.OPEN) {
                webSocket.send(JSON.stringify({
                    type: joinConfirmed ? 'session-error' : 'login-error',
                    message: joinConfirmed ? 'The MeshRelay guest connection closed.' : 'MeshRelay closed the guest event before joining.'
                }));
                stopSession();
                if (!joinConfirmed) webSocket.close(1011, 'Guest event closed before join');
            }
        });
    };

    webSocket.once('message', async (raw, isBinary) => {
        handled = true;
        clearTimeout(timer);
        if (isBinary) {
            webSocket.close(1008, 'Text sign-in request required');
            return;
        }

        try {
            const connection = JSON.parse(raw.toString('utf8'));
            if (Buffer.isBuffer(raw)) raw.fill(0);
            if (!connection || (connection.type !== 'connect' && connection.type !== 'guest-connect')) {
                throw new Error('Send a Chatter connection request');
            }
            const cloudTakToken = connection.cloudTakToken;
            const cloudTakUser = await verifyCloudTakSession(cloudTakToken);
            delete connection.cloudTakToken;
            if (webSocket.readyState !== WebSocket.OPEN) return;
            stopCloudTakMonitor = monitorCloudTakSession({
                verify: verifyCloudTakSession,
                token: cloudTakToken,
                username: cloudTakUser.cloudTakUsername,
                onInvalid: () => {
                    if (webSocket.readyState !== WebSocket.OPEN) return;
                    try {
                        webSocket.send(JSON.stringify({
                            type: 'session-error',
                            cloudTakSessionError: true,
                            message: 'Your CloudTAK session has expired. Sign in to CloudTAK again.'
                        }));
                    } finally {
                        stopSession();
                        webSocket.close(1008, 'CloudTAK session expired');
                    }
                }
            });
            const enteredCallsign = typeof connection.callsign === 'string' ? connection.callsign.trim() : '';
            let agency;
            let username;
            let result;
            if (connection.type === 'guest-connect') {
                if (!enabledMethods().guest) throw new Error('Guest event sign-in is not enabled by your CloudTAK administrator.');
                const guestEvent = runtimeConfig.guestEvents.find((event) => event.id === connection.eventId);
                if (!guestEvent) throw new Error('That MeshRelay guest event is no longer available. Ask your administrator to check the Chatter event list.');
                sessionCallsign = resolveSessionCallsign(cloudTakUser, enteredCallsign);
                startGuestSession(guestEvent, sessionCallsign);
                webSocket.on('message', handleClientMessage);
                return;
            }

            let existingSession;
            if (typeof connection.nativeSessionId === 'string') {
                const pending = pendingNativeSessions.get(connection.nativeSessionId);
                if (pending && pending.expiresAt > Date.now() && pending.mobile === mobile
                    && pending.cloudTakUsername === cloudTakUser.cloudTakUsername) {
                    pendingNativeSessions.delete(connection.nativeSessionId);
                    existingSession = pending;
                    gatewaySession = pending.session;
                }
                if (!existingSession) throw new Error('Your MeshRelay sign-in expired. Enter your credentials again.');
            }
            const device = mobile
                ? decryptDevice(connection.deviceToken, cloudTakUser.cloudTakUsername, true)
                : decryptDeviceCookie(request.headers.cookie, cloudTakUser.cloudTakUsername);
            delete connection.deviceToken;
            if (!existingSession && !device) {
                throw new Error('Sign in with MeshRelay username and password or continue with organization sign-in first.');
            }
            agency = existingSession?.agency || device?.agency;
            username = existingSession?.username || device?.username;
            const authMethod = existingSession?.authMethod || device?.authMethod;
            if (existingSession && (existingSession.meshRelayHost !== runtimeConfig.meshRelayHost
                || existingSession.meshRelayPort !== runtimeConfig.meshRelayPort
                || existingSession.meshRelayFingerprint !== runtimeConfig.meshRelayServerFingerprint)) {
                throw new Error('Chatter MeshRelay settings changed during sign-in. Enter your credentials again.');
            }
            if (!enabledMethods()[authMethod]) throw new Error('This MeshRelay sign-in method has been disabled by your CloudTAK administrator. Sign in using an enabled option.');
            sessionCallsign = resolveSessionCallsign(cloudTakUser, enteredCallsign);
            result = existingSession
                ? { authenticated: true, message: 'MeshRelay account verified.', session: existingSession.session }
                : await authenticate({
                    host: runtimeConfig.meshRelayHost,
                    port: runtimeConfig.meshRelayPort,
                    serverFingerprint: runtimeConfig.meshRelayServerFingerprint,
                    agency,
                    username,
                    credential: device.credential
                });
            gatewaySession = result.session;
            if (webSocket.readyState !== WebSocket.OPEN) {
                stopSession();
                return;
            }
            gatewaySession.onPacket = (packet) => {
                if (webSocket.readyState !== 1) return;
                if (packet.length > 0 && !observedPacketTypes.has(packet[0])) {
                    observedPacketTypes.add(packet[0]);
                    console.info(`[chatter-gateway] MeshRelay packet type=0x${packet[0].toString(16).padStart(2, '0')} bytes=${packet.length}`);
                }
                const channels = parseChannelNames(packet);
                if (channels) {
                    joinConfirmed = true;
                    clearTimeout(joinTimer);
                    joinTimer = undefined;
                    availableChannels = channels;
                    availableChannelIds = new Set(channels.map((channel) => channel.id));
                    if (pendingChannel !== undefined) {
                        const requestedChannel = pendingChannel;
                        clearPendingChannel();
                        if (availableChannelIds.has(requestedChannel)) {
                            currentChannel = requestedChannel;
                        } else {
                            webSocket.send(JSON.stringify({
                                type: 'channel-error',
                                channel: requestedChannel,
                                message: 'MeshRelay did not confirm that channel. The previous channel is still selected.'
                            }));
                        }
                    }
                    webSocket.send(JSON.stringify({ type: 'channels', channels, currentChannel }));
                    return;
                }

                const notice = parseServerNotice(packet);
                if (notice?.sender === 'Server' && pendingChannel !== undefined) {
                    const requestedChannel = pendingChannel;
                    clearPendingChannel();
                    webSocket.send(JSON.stringify({
                        type: 'channel-error',
                        channel: requestedChannel,
                        message: notice.content || 'MeshRelay rejected the channel change.'
                    }));
                    return;
                }
                if (notice?.sender === 'Server' && !joinConfirmed) {
                    clearTimeout(joinTimer);
                    webSocket.send(JSON.stringify({
                        type: 'callsign-error',
                        message: notice.content || 'MeshRelay rejected this callsign.'
                    }));
                    stopSession();
                    setTimeout(() => webSocket.close(1008, 'MeshRelay rejected callsign'), 1000);
                    return;
                }

                const floor = parseFloorPacket(packet);
                if (floor) {
                    if (floor.channel !== currentChannel) return;
                    if (floor.type === 'floor-granted') {
                        if (floor.username !== sessionCallsign) return;
                        if (!pttHeld) {
                            void gatewaySession.send(createFloorRequestPacket(currentChannel, sessionCallsign, 0)).catch(() => {});
                            return;
                        }
                        if (floor.queuePosition > 0) {
                            webSocket.send(JSON.stringify({
                                type: 'floor-queued',
                                channel: floor.channel,
                                position: floor.queuePosition
                            }));
                            return;
                        }
                        floorGranted = true;
                        webSocket.send(JSON.stringify({ type: 'floor-granted', channel: floor.channel }));
                        return;
                    }
                    if (floor.type === 'floor-denied') {
                        pttHeld = false;
                        floorGranted = false;
                        webSocket.send(JSON.stringify({
                            type: 'floor-denied',
                            channel: floor.channel,
                            reason: floor.reason,
                            holder: floor.holder
                        }));
                        return;
                    }
                    if (floor.type === 'floor-preempted') {
                        pttHeld = false;
                        floorGranted = false;
                        webSocket.send(JSON.stringify({
                            type: 'floor-preempted',
                            channel: floor.channel,
                            preemptedBy: floor.preemptedBy
                        }));
                        return;
                    }
                    if (floor.type === 'floor-idle') {
                        handleFloorIdle(floor.channel);
                        return;
                    }
                    if (floor.type === 'floor-taken') {
                        webSocket.send(JSON.stringify({
                            type: 'floor-state',
                            channel: floor.channel,
                            holder: floor.username
                        }));
                        return;
                    }
                }

                const audio = parseAudioPacket(packet);
                if (audio && !inboundAudioSummaryLogged) {
                    inboundAudioSummaryLogged = true;
                    console.info(`[chatter-gateway] Incoming audio parsed wireType=0x${packet[0].toString(16).padStart(2, '0')} codec=0x${audio.codec.toString(16).padStart(2, '0')} bytes=${audio.audioData.length} joined=${joinConfirmed} sameCallsign=${audio.username === sessionCallsign}`);
                }
                if (audio && joinConfirmed && audio.username !== sessionCallsign) {
                    const browserPacket = packet[0] === 0x13
                        ? createAudioPacket(audio.username, audio.codec, audio.audioData)
                        : packet;
                    webSocket.send(browserPacket, { binary: true });
                }
            };
            gatewaySession.onError = () => {
                if (webSocket.readyState === 1) {
                    webSocket.send(JSON.stringify({
                        type: 'session-error',
                        message: 'The MeshRelay session disconnected. Sign in again to reconnect.'
                    }));
                    webSocket.close(1011, 'MeshRelay session disconnected');
                }
            };
            webSocket.send(JSON.stringify({
                type: 'authenticated',
                // The upstream success message may contain a device credential.
                message: 'MeshRelay account verified.',
                voiceAvailable: true,
                callsign: sessionCallsign,
                agency,
                username
            }));
            webSocket.on('message', handleClientMessage);
            joinTimer = setTimeout(() => {
                if (!joinConfirmed && webSocket.readyState === 1) {
                    webSocket.send(JSON.stringify({
                        type: 'callsign-error',
                        message: 'MeshRelay did not confirm the callsign. Check it and sign in again.'
                    }));
                    stopSession();
                    webSocket.close(1008, 'MeshRelay callsign confirmation timed out');
                }
            }, 8000);
            await gatewaySession.send(createJoinPacket(sessionCallsign, 0));
            if (webSocket.readyState !== 1 || !gatewaySession) return;
            await gatewaySession.send(createHeartbeatPacket(sessionCallsign));
            if (webSocket.readyState !== 1 || !gatewaySession) return;
            heartbeatTimer = setInterval(() => {
                if (gatewaySession) {
                    void gatewaySession.send(createHeartbeatPacket(sessionCallsign)).catch(() => {
                        if (webSocket.readyState === 1) webSocket.close(1011, 'MeshRelay heartbeat failed');
                    });
                }
            }, 10000);
        } catch (error) {
            stopSession();
            if (webSocket.readyState !== 1) return;
            webSocket.send(JSON.stringify({
                type: 'login-error',
                cloudTakSessionError: error instanceof CloudTakSessionError,
                message: error instanceof Error ? error.message : 'MeshRelay sign-in failed'
            }));
            setTimeout(() => webSocket.close(1008, 'Sign-in failed'), 1500);
        }
    });

    webSocket.on('close', () => {
        clearInterval(browserHeartbeatTimer);
        clearTimeout(timer);
        stopSession();
    });
    webSocket.on('error', () => {
        clearInterval(browserHeartbeatTimer);
        clearTimeout(timer);
        stopSession();
    });
});

http.listen(port, '0.0.0.0', () => {
    process.stdout.write(`Chatter gateway listening on ${port}\n`);
});
