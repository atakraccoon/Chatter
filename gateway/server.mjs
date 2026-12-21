/* global process */

import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import {
    authenticate,
    createHeartbeatPacket,
    createJoinPacket,
    parseChannelNames,
    parseServerNotice
} from './mrs1.mjs';

const port = Number(process.env.CHATTER_GATEWAY_PORT || 8080);
const allowedOrigin = process.env.CHATTER_ALLOWED_ORIGIN;
const meshRelayHost = process.env.MESHRELAY_HOST;
const meshRelayPort = Number(process.env.MESHRELAY_PORT || 5000);
const meshRelayServerFingerprint = process.env.MESHRELAY_SERVER_FINGERPRINT || '';
const loginPath = '/chatter/ws';

if (!allowedOrigin || !/^https:\/\//u.test(allowedOrigin)) {
    throw new Error('CHATTER_ALLOWED_ORIGIN must be the exact HTTPS CloudTAK origin');
}
if (!meshRelayHost || !/^[0-9a-fA-F]{64}$/u.test(meshRelayServerFingerprint)) {
    throw new Error('Set MESHRELAY_HOST and the pinned 64-character MESHRELAY_SERVER_FINGERPRINT');
}
if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(meshRelayPort) || meshRelayPort < 1 || meshRelayPort > 65535) {
    throw new Error('Gateway and MeshRelay ports must be valid TCP/UDP port numbers');
}

const http = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end('{"status":"ready","voiceAvailable":false}');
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

webSockets.on('connection', (webSocket) => {
    let handled = false;
    let gatewaySession;
    let heartbeatTimer;
    let pendingChannel;
    let pendingChannelTimer;
    let currentChannel = 0;
    let availableChannels = [];
    let availableChannelIds = new Set();
    const timer = setTimeout(() => {
        if (!handled) webSocket.close(1008, 'Send a sign-in request first');
    }, 10000);
    const clearPendingChannel = () => {
        clearTimeout(pendingChannelTimer);
        pendingChannelTimer = undefined;
        pendingChannel = undefined;
    };
    const stopSession = () => {
        clearInterval(heartbeatTimer);
        clearPendingChannel();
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

        let request;
        let password;
        try {
            request = JSON.parse(raw.toString('utf8'));
            if (!request || request.type !== 'login') throw new Error('Send a sign-in request');
            password = request.password;
            const agency = request.agency;
            const username = request.username;
            request.password = '';
            request = null;

            const result = await authenticate({
                host: meshRelayHost,
                port: meshRelayPort,
                serverFingerprint: meshRelayServerFingerprint,
                agency,
                username,
                password
            });
            gatewaySession = result.session;
            gatewaySession.onPacket = (packet) => {
                if (webSocket.readyState !== 1) return;
                const channels = parseChannelNames(packet);
                if (channels) {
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
                if (notice && pendingChannel !== undefined) {
                    const requestedChannel = pendingChannel;
                    clearPendingChannel();
                    webSocket.send(JSON.stringify({
                        type: 'channel-error',
                        channel: requestedChannel,
                        message: notice.content || 'MeshRelay rejected the channel change.'
                    }));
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
                voiceAvailable: false
            }));
            await gatewaySession.send(createJoinPacket(username, 0));
            if (webSocket.readyState !== 1 || !gatewaySession) return;
            await gatewaySession.send(createHeartbeatPacket(username));
            if (webSocket.readyState !== 1 || !gatewaySession) return;
            webSocket.on('message', (commandRaw, commandIsBinary) => {
                if (commandIsBinary || webSocket.readyState !== 1) return;
                let command;
                try {
                    command = JSON.parse(commandRaw.toString('utf8'));
                } catch {
                    return;
                }
                if (!command || command.type !== 'join-channel') return;
                if (!Number.isInteger(command.channel) || !availableChannelIds.has(command.channel)) {
                    webSocket.send(JSON.stringify({
                        type: 'channel-error',
                        message: 'Choose a channel from the MeshRelay agency channel list.'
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
                void gatewaySession.send(createJoinPacket(username, command.channel)).catch(() => {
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
            });
            heartbeatTimer = setInterval(() => {
                if (gatewaySession) {
                    void gatewaySession.send(createHeartbeatPacket(username)).catch(() => {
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
