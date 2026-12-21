/* global Buffer, URL, process */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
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
const allowedOrigin = process.env.CHATTER_ALLOWED_ORIGIN;
const meshRelayHost = process.env.MESHRELAY_HOST;
const meshRelayPort = Number(process.env.MESHRELAY_PORT || 5000);
const meshRelayServerFingerprint = process.env.MESHRELAY_SERVER_FINGERPRINT || '';
const meshRelayEnrollUrl = process.env.MESHRELAY_ENROLL_URL || '';
const deviceCookieKeyHex = process.env.CHATTER_DEVICE_COOKIE_KEY || '';
const loginPath = '/chatter/ws';
const deviceCookieName = 'chatter_device';
const deviceCookieMaxAge = 60 * 60 * 24 * 30;
const deviceCookieKey = /^[0-9a-f]{64}$/iu.test(deviceCookieKeyHex)
    ? Buffer.from(deviceCookieKeyHex, 'hex')
    : undefined;
const gatewayFileUrl = new URL('.', import.meta.url);
const enrollCompleteScript = readFileSync(new URL('enroll-complete.js', gatewayFileUrl), 'utf8');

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
if (!isExactHttpsOrigin(allowedOrigin)) {
    throw new Error('CHATTER_ALLOWED_ORIGIN must be the exact HTTPS CloudTAK origin');
}
if (!meshRelayHost || !/^[0-9a-fA-F]{64}$/u.test(meshRelayServerFingerprint)) {
    throw new Error('Set MESHRELAY_HOST and the pinned 64-character MESHRELAY_SERVER_FINGERPRINT');
}
try {
    const enrollUrl = new URL(meshRelayEnrollUrl);
    if (enrollUrl.protocol !== 'https:' || !enrollUrl.hostname || enrollUrl.username || enrollUrl.password
        || enrollUrl.pathname !== '/enroll' || enrollUrl.search || enrollUrl.hash) {
        throw new Error();
    }
} catch {
    throw new Error('MESHRELAY_ENROLL_URL must be the HTTPS MeshRelay /enroll URL without a query or fragment');
}
if (!deviceCookieKey) {
    throw new Error('CHATTER_DEVICE_COOKIE_KEY must be 64 hex characters generated with openssl rand -hex 32');
}
if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(meshRelayPort) || meshRelayPort < 1 || meshRelayPort > 65535) {
    throw new Error('Gateway and MeshRelay ports must be valid TCP/UDP port numbers');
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

function sendJson(response, status, value, extraHeaders = {}) {
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...extraHeaders
    });
    response.end(JSON.stringify(value));
}

function cookieValue(header, name) {
    for (const part of (header || '').split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
    }
    return '';
}

function encryptDeviceCookie(device) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deviceCookieKey, iv);
    cipher.setAAD(Buffer.from(deviceCookieName, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(device), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

function decryptDeviceCookie(cookieHeader) {
    const encoded = cookieValue(cookieHeader, deviceCookieName);
    if (!encoded || encoded.length > 2048) return undefined;
    try {
        const bytes = Buffer.from(encoded, 'base64url');
        if (bytes.length < 30) return undefined;
        const iv = bytes.subarray(0, 12);
        const tag = bytes.subarray(12, 28);
        const decipher = createDecipheriv('aes-256-gcm', deviceCookieKey, iv);
        decipher.setAAD(Buffer.from(deviceCookieName, 'utf8'));
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        const device = JSON.parse(plaintext.toString('utf8'));
        if (typeof device?.agency !== 'string'
            || typeof device?.username !== 'string'
            || typeof device?.credential !== 'string'
            || !/^[0-9a-f]{64}$/iu.test(device.credential)) return undefined;
        return device;
    } catch {
        return undefined;
    }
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

function clearDeviceCookieHeader() {
    return `${deviceCookieName}=; Path=/chatter; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

const http = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
        sendJson(response, 200, { status: 'ready', voiceAvailable: true, organizationSignIn: true });
        return;
    }
    if (request.method === 'GET' && request.url === '/chatter/config') {
        const savedDevice = decryptDeviceCookie(request.headers.cookie);
        sendJson(response, 200, {
            meshRelayEnrollUrl,
            deviceAvailable: Boolean(savedDevice),
            agency: savedDevice?.agency,
            username: savedDevice?.username
        });
        return;
    }
    if (request.method === 'GET' && request.url === '/chatter/enroll/complete') {
        response.writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
            'cross-origin-opener-policy': 'same-origin',
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY'
        });
        response.end(enrollCompleteHtml);
        return;
    }
    if (request.method === 'GET' && request.url === '/chatter/enroll-complete.js') {
        response.writeHead(200, {
            'content-type': 'text/javascript; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': "default-src 'none'",
            'x-content-type-options': 'nosniff'
        });
        response.end(enrollCompleteScript);
        return;
    }
    if (request.method === 'POST' && request.url === '/chatter/device/claim') {
        void (async () => {
            if (request.headers.origin !== allowedOrigin
                || (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
                sendJson(response, 403, { message: 'Start the MeshRelay organization sign-in from Chatter.' });
                return;
            }
            if (String(request.headers['content-type'] || '').toLowerCase().split(';', 1)[0].trim() !== 'application/json') {
                sendJson(response, 415, { message: 'Send the one-time MeshRelay code as JSON.' });
                return;
            }

            let authenticatedSession;
            try {
                const body = await readJsonBody(request);
                const result = await authenticate({
                    host: meshRelayHost,
                    port: meshRelayPort,
                    serverFingerprint: meshRelayServerFingerprint,
                    agency: body?.agency,
                    username: body?.username,
                    credential: body?.credential
                });
                authenticatedSession = result.session;
                if (!result.deviceKey) {
                    throw new Error('MeshRelay did not return a new device key. Use the code from its self-enrollment page.');
                }
                const device = {
                    agency: body.agency,
                    username: body.username,
                    credential: result.deviceKey
                };
                await authenticatedSession.close();
                authenticatedSession = undefined;
                sendJson(response, 200, {
                    status: 'ready',
                    agency: device.agency,
                    username: device.username
                }, {
                    'set-cookie': `${deviceCookieName}=${encryptDeviceCookie(device)}; Path=/chatter; Max-Age=${deviceCookieMaxAge}; HttpOnly; Secure; SameSite=Strict`
                });
            } catch (error) {
                if (authenticatedSession) await authenticatedSession.close();
                sendJson(response, 401, {
                    message: error instanceof Error ? error.message : 'MeshRelay enrollment could not be completed.'
                });
            }
        })();
        return;
    }
    if (request.method === 'POST' && request.url === '/chatter/device/logout') {
        if (request.headers.origin !== allowedOrigin) {
            sendJson(response, 403, { message: 'Sign-out request did not come from CloudTAK.' });
            return;
        }
        sendJson(response, 200, { status: 'signed-out' }, { 'set-cookie': clearDeviceCookieHeader() });
        return;
    }
    response.writeHead(404, { 'cache-control': 'no-store' });
    response.end();
});

const webSockets = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false
});

http.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    if (request.url !== loginPath || origin !== allowedOrigin) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
    }
    webSockets.handleUpgrade(request, socket, head, (webSocket) => {
        webSockets.emit('connection', webSocket, request);
    });
});

webSockets.on('connection', (webSocket, request) => {
    let handled = false;
    let gatewaySession;
    let heartbeatTimer;
    let joinTimer;
    let pendingChannel;
    let pendingChannelTimer;
    let currentChannel = 0;
    let availableChannels = [];
    let availableChannelIds = new Set();
    let sessionCallsign;
    let joinConfirmed = false;
    let pttHeld = false;
    let floorGranted = false;
    const observedPacketTypes = new Set();
    let inboundAudioSummaryLogged = false;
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
        if (shouldRelease && gatewaySession && sessionCallsign && joinConfirmed) {
            void gatewaySession.send(createFloorRequestPacket(currentChannel, sessionCallsign, 0)).catch(() => {});
        }
        if (notify && webSocket.readyState === 1) webSocket.send(JSON.stringify({ type: 'floor-released' }));
    };
    const handleClientMessage = (commandRaw, commandIsBinary) => {
        if (webSocket.readyState !== 1) return;
        if (commandIsBinary) {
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
        clearInterval(heartbeatTimer);
        clearTimeout(joinTimer);
        clearPendingChannel();
        releaseFloor();
        const activeSession = gatewaySession;
        gatewaySession = undefined;
        if (activeSession) void activeSession.close();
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
            if (!connection || connection.type !== 'connect') throw new Error('Send a Chatter connection request');
            const device = decryptDeviceCookie(request.headers.cookie);
            if (!device) throw new Error('Sign in through the MeshRelay organization page first.');
            const agency = device.agency;
            const username = device.username;
            const enteredCallsign = typeof connection.callsign === 'string' ? connection.callsign.trim() : '';
            sessionCallsign = validateCallsign(enteredCallsign || username);
            const authentication = authenticate({
                host: meshRelayHost,
                port: meshRelayPort,
                serverFingerprint: meshRelayServerFingerprint,
                agency,
                username,
                credential: device.credential
            });

            const result = await authentication;
            gatewaySession = result.session;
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
                        webSocket.send(JSON.stringify({ type: 'floor-state', channel: floor.channel, holder: '' }));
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
                message: result.message,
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
                message: error instanceof Error ? error.message : 'MeshRelay sign-in failed'
            }));
            setTimeout(() => webSocket.close(1008, 'Sign-in failed'), 1500);
        }
    });

    webSocket.on('close', () => {
        clearTimeout(timer);
        stopSession();
    });
    webSocket.on('error', () => {
        clearTimeout(timer);
        stopSession();
    });
});

http.listen(port, '0.0.0.0', () => {
    process.stdout.write(`Chatter gateway listening on ${port}\n`);
});
