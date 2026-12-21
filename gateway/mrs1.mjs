/* global Buffer */

import {
    createCipheriv,
    createDecipheriv,
    createHash,
    createHmac,
    createPrivateKey,
    createPublicKey,
    diffieHellman,
    generateKeyPairSync,
    pbkdf2Sync,
    randomBytes,
    timingSafeEqual
} from 'node:crypto';
import dgram from 'node:dgram';

const HELLO = 0x40;
const HELLO_REPLY = 0x41;
const AUTH = 0x42;
const AUTH_REPLY = 0x43;
const RETRY = 0x45;
const VERSION = 1;
const SEC_DATA = 0x44;
const HEARTBEAT = 0x02;
const JOIN = 0x03;
const LEAVE = 0x04;
const AUDIO_PCM = 0x00;
const AUDIO_OPUS = 0x10;
const AUDIO_RTP = 0x13;
const RTP_HEADER_LENGTH = 12;
const FLOOR_REQUEST = 0x20;
const FLOOR_GRANTED = 0x21;
const FLOOR_DENIED = 0x22;
const FLOOR_PREEMPTED = 0x23;
const FLOOR_IDLE = 0x24;
const FLOOR_TAKEN = 0x25;
const CHANNEL_NAMES = 0x32;
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function hash(...parts) {
    const h = createHash('sha256');
    for (const part of parts) h.update(part);
    return h.digest();
}

function hmac(key, ...parts) {
    const h = createHmac('sha256', key);
    for (const part of parts) h.update(part);
    return h.digest();
}

function expand(prk, label, transcript) {
    return hmac(prk, Buffer.from(label, 'ascii'), transcript, Buffer.from([1]));
}

function x25519Public(raw) {
    return createPublicKey({
        key: Buffer.concat([X25519_SPKI_PREFIX, raw]),
        format: 'der',
        type: 'spki'
    });
}

function x25519Private(raw) {
    return createPrivateKey({
        key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
        format: 'der',
        type: 'pkcs8'
    });
}

function rawPublic(key) {
    return key.export({ format: 'der', type: 'spki' }).subarray(-32);
}

function seal(key, nonce, plaintext, aad) {
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function open(key, nonce, ciphertextAndTag, aad) {
    if (ciphertextAndTag.length < 16) throw new Error('MeshRelay returned a short authentication reply');
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(ciphertextAndTag.subarray(-16));
    return Buffer.concat([
        decipher.update(ciphertextAndTag.subarray(0, -16)),
        decipher.final()
    ]);
}

function putString(value) {
    const bytes = Buffer.from(value, 'utf8');
    if (bytes.length > 0xffff) throw new Error('MeshRelay login field is too long');
    const out = Buffer.allocUnsafe(2 + bytes.length);
    out.writeUInt16BE(bytes.length, 0);
    bytes.copy(out, 2);
    return out;
}

function readString(input, offset) {
    if (offset + 2 > input.length) throw new Error('MeshRelay returned an incomplete login reply');
    const length = input.readUInt16BE(offset);
    const start = offset + 2;
    if (start + length > input.length) throw new Error('MeshRelay returned an incomplete login reply');
    return { value: input.subarray(start, start + length).toString('utf8'), next: start + length };
}

function receive(socket, timeoutMs) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off('message', onMessage);
            reject(new Error('MeshRelay authentication timed out'));
        }, timeoutMs);
        const onMessage = (packet) => {
            clearTimeout(timer);
            resolve(packet);
        };
        socket.once('message', onMessage);
    });
}

function send(socket, packet) {
    return new Promise((resolve, reject) => {
        socket.send(packet, (error) => error ? reject(error) : resolve());
    });
}

function validateLoginField(value, label, maxBytes) {
    if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value, 'utf8') > maxBytes) {
        throw new Error(`Enter a valid MeshRelay ${label}`);
    }
    for (const character of value) {
        const codePoint = character.codePointAt(0);
        if (codePoint <= 0x1f || codePoint === 0x7f) {
            throw new Error(`MeshRelay ${label} contains unsupported characters`);
        }
    }
    return value;
}

export function validateCallsign(value) {
    return validateLoginField(value, 'callsign', 64);
}

function parseAuthReply(packet, keys) {
    if (packet.length < 30 || packet[0] !== AUTH_REPLY || packet[1] !== VERSION) {
        throw new Error('MeshRelay returned an invalid authentication reply');
    }
    const nonce = packet.subarray(2, 14);
    const ciphertext = packet.subarray(14);
    const body = open(keys.hsS2C, nonce, ciphertext, keys.th3);
    if (body.length < 39) throw new Error('MeshRelay returned an incomplete authentication reply');

    const status = body[0];
    const session = body.readUInt32BE(1);
    const serverSignature = body.subarray(5, 37);
    const { value: message } = readString(body, 37);
    if (status !== 1) throw new Error(message || 'MeshRelay rejected this sign-in');

    const expected = hmac(keys.serverKey, keys.authMessage);
    if (serverSignature.length !== expected.length || !timingSafeEqual(serverSignature, expected)) {
        throw new Error('MeshRelay account proof could not be verified');
    }
    const deviceKey = message.match(/(?:^|\|)devkey=([0-9a-f]{64})(?:\||$)/iu)?.[1]?.toLowerCase();
    return { session, message, deviceKey };
}

function sessionNonce(counter) {
    const nonce = Buffer.alloc(12);
    nonce.writeUInt32BE(counter, 8);
    return nonce;
}

class MRS1Session {
    constructor(socket, id, clientKey, serverKey) {
        this.socket = socket;
        this.id = id;
        this.clientKey = clientKey;
        this.serverKey = serverKey;
        this.sendCounter = 0;
        this.receiveHigh = 0;
        this.receiveCounters = new Set();
        this.reportedReceiveReasons = new Set();
        this.closed = false;
        this.closePromise = undefined;
        this.onPacket = () => {};
        this.onError = () => {};
        this.reportReceiveReason = (reason, packetLength) => {
            if (this.reportedReceiveReasons.has(reason)) return;
            this.reportedReceiveReasons.add(reason);
            console.info(`[chatter-gateway] MeshRelay UDP ${reason}; bytes=${packetLength}`);
        };
        this.handleMessage = (packet) => {
            if (packet.length < 25 || packet[0] !== SEC_DATA) {
                this.reportReceiveReason('ignored non-session datagram', packet.length);
                return;
            }
            if (packet.readUInt32BE(1) !== this.id) {
                this.reportReceiveReason('ignored datagram for another session', packet.length);
                return;
            }
            const counter = packet.readUInt32BE(5);
            if (counter === 0 || (counter <= this.receiveHigh && this.receiveHigh - counter >= 64) || this.receiveCounters.has(counter)) {
                this.reportReceiveReason('ignored duplicate or out-of-window session counter', packet.length);
                return;
            }

            let inner;
            try {
                inner = open(this.serverKey, sessionNonce(counter), packet.subarray(9), packet.subarray(0, 9));
            } catch {
                this.reportReceiveReason('rejected session authentication tag', packet.length);
                return;
            }
            if (counter > this.receiveHigh) {
                this.receiveHigh = counter;
                const oldestAccepted = counter - 63;
                for (const seenCounter of this.receiveCounters) {
                    if (seenCounter < oldestAccepted) this.receiveCounters.delete(seenCounter);
                }
            }
            this.receiveCounters.add(counter);
            if (inner.length > 0) this.onPacket(inner);
        };
        this.handleError = (error) => {
            if (this.closed) return;
            this.onError(error);
            void this.close(false);
        };
        socket.on('message', this.handleMessage);
        socket.on('error', this.handleError);
    }

    encode(inner) {
        this.sendCounter += 1;
        if (this.sendCounter >= 0x80000000 || this.sendCounter === 0) {
            throw new Error('MeshRelay session needs to sign in again');
        }
        const header = Buffer.alloc(9);
        header[0] = SEC_DATA;
        header.writeUInt32BE(this.id, 1);
        header.writeUInt32BE(this.sendCounter, 5);
        return Buffer.concat([header, seal(this.clientKey, sessionNonce(this.sendCounter), inner, header)]);
    }

    send(inner) {
        if (this.closed) return Promise.reject(new Error('MeshRelay session is closed'));
        return new Promise((resolve, reject) => {
            try {
                this.socket.send(this.encode(inner), (error) => error ? reject(error) : resolve());
            } catch (error) {
                reject(error);
            }
        });
    }

    close(sendLeave = true) {
        if (this.closePromise) return this.closePromise;
        this.closed = true;
        this.socket.off('message', this.handleMessage);
        this.socket.off('error', this.handleError);
        this.closePromise = (async () => {
            if (sendLeave) {
                try {
                    const leave = this.encode(Buffer.from([LEAVE]));
                    await new Promise((resolve) => this.socket.send(leave, () => resolve()));
                } catch {
                    // The session may already be gone; closing the UDP socket is still safe.
                }
            }
            try {
                this.socket.close();
            } catch {
                // A failed connect can leave the socket unbound.
            }
        })();
        return this.closePromise;
    }
}

export function createJoinPacket(callsign, channel) {
    const channelBytes = Buffer.alloc(4);
    channelBytes.writeInt32BE(channel, 0);
    return Buffer.concat([Buffer.from([JOIN]), putString(callsign), channelBytes]);
}

export function createHeartbeatPacket(callsign) {
    return Buffer.concat([Buffer.from([HEARTBEAT]), putString(callsign)]);
}

export function createFloorRequestPacket(channel, callsign, priority) {
    const channelBytes = Buffer.allocUnsafe(4);
    channelBytes.writeInt32BE(channel, 0);
    return Buffer.concat([Buffer.from([FLOOR_REQUEST]), channelBytes, putString(callsign), Buffer.from([priority])]);
}

export function createAudioPacket(callsign, codec, audioData) {
    if (codec !== AUDIO_PCM && codec !== AUDIO_OPUS) throw new Error('Unsupported MeshRelay audio codec');
    if (!Buffer.isBuffer(audioData) || audioData.length === 0 || audioData.length > 4000) {
        throw new Error('Invalid MeshRelay audio frame');
    }
    const audioLength = Buffer.allocUnsafe(4);
    audioLength.writeInt32BE(audioData.length, 0);
    return Buffer.concat([Buffer.from([codec]), putString(callsign), audioLength, audioData]);
}

export function parseAudioPacket(packet) {
    const isRtpOpus = packet[0] === AUDIO_RTP;
    if (isRtpOpus && packet.length < 1 + RTP_HEADER_LENGTH + 7) return undefined;
    if (!isRtpOpus && packet.length < 7) return undefined;
    if (!isRtpOpus && packet[0] !== AUDIO_PCM && packet[0] !== AUDIO_OPUS) return undefined;
    try {
        const bodyOffset = isRtpOpus ? 1 + RTP_HEADER_LENGTH : 1;
        const username = readString(packet, bodyOffset);
        if (username.next + 4 > packet.length) return undefined;
        const audioLength = packet.readInt32BE(username.next);
        const audioStart = username.next + 4;
        if (audioLength < 1 || audioLength > 4000 || audioStart + audioLength !== packet.length) return undefined;
        const codec = isRtpOpus ? AUDIO_OPUS : packet[0];
        if (codec === AUDIO_PCM && audioLength % 2 !== 0) return undefined;
        return {
            codec,
            username: username.value,
            audioData: packet.subarray(audioStart)
        };
    } catch {
        return undefined;
    }
}

export function parseFloorPacket(packet) {
    if (packet.length < 5) return undefined;
    const channel = packet.readInt32BE(1);
    try {
        if (packet[0] === FLOOR_GRANTED) {
            const user = readString(packet, 5);
            if (user.next + 3 > packet.length) return undefined;
            return {
                type: 'floor-granted',
                channel,
                username: user.value,
                durationSeconds: packet.readUInt16BE(user.next),
                queuePosition: packet[user.next + 2]
            };
        }
        if (packet[0] === FLOOR_DENIED) {
            if (packet.length < 7) return undefined;
            const holder = readString(packet, 7);
            return {
                type: 'floor-denied',
                channel,
                reason: packet[5],
                queuePosition: packet[6],
                holder: holder.value
            };
        }
        if (packet[0] === FLOOR_PREEMPTED) {
            const user = readString(packet, 5);
            if (user.next + 1 > packet.length) return undefined;
            return { type: 'floor-preempted', channel, preemptedBy: user.value, priority: packet[user.next] };
        }
        if (packet[0] === FLOOR_IDLE) return { type: 'floor-idle', channel };
        if (packet[0] === FLOOR_TAKEN) {
            const user = readString(packet, 5);
            if (user.next + 1 > packet.length) return undefined;
            return { type: 'floor-taken', channel, username: user.value, priority: packet[user.next] };
        }
    } catch {
        return undefined;
    }
    return undefined;
}

export function parseChannelNames(packet) {
    if (packet.length < 3 || packet[0] !== CHANNEL_NAMES) return undefined;
    const count = packet.readUInt16BE(1);
    if (count > 256) return undefined;
    const channels = [];
    let offset = 3;
    try {
        for (let id = 0; id < count; id += 1) {
            const parsed = readString(packet, offset);
            channels.push({ id, name: parsed.value || `Channel ${id + 1}` });
            offset = parsed.next;
        }
    } catch {
        return undefined;
    }
    return channels;
}

export function parseServerNotice(packet) {
    if (packet.length < 1 || packet[0] !== 0x01) return undefined;
    try {
        const sender = readString(packet, 1);
        const recipient = readString(packet, sender.next);
        const content = readString(packet, recipient.next);
        return { sender: sender.value, recipient: recipient.value, content: content.value };
    } catch {
        return undefined;
    }
}

/** Performs MRS1 sign-in with a password, device key, or one-time enrollment code. */
export async function authenticate({ host, port, serverFingerprint, agency, username, credential }) {
    const cleanAgency = validateLoginField(agency, 'agency', 128);
    const cleanUsername = validateLoginField(username, 'username', 128);
    if (typeof credential !== 'string' || credential.length === 0 || Buffer.byteLength(credential, 'utf8') > 1024) {
        throw new Error('Enter a valid MeshRelay credential');
    }
    if (!/^[0-9a-fA-F]{64}$/u.test(serverFingerprint)) {
        throw new Error('MeshRelay server fingerprint is not configured correctly');
    }

    const pinnedServerFingerprint = Buffer.from(serverFingerprint, 'hex');
    const socket = dgram.createSocket('udp4');
    let keepSession = false;
    try {
        await new Promise((resolve, reject) => {
            socket.once('error', reject);
            socket.connect(port, host, () => {
                socket.off('error', reject);
                resolve();
            });
        });

        const { publicKey: clientPublicKey, privateKey: clientPrivateKey } = generateKeyPairSync('x25519');
        const clientPublicRaw = rawPublic(clientPublicKey);
        const clientPrivateRaw = clientPrivateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
        const clientNonce = randomBytes(16);
        const cookieZeros = Buffer.alloc(16);
        const helloHeader = Buffer.from([HELLO, VERSION]);
        const helloPadding = Buffer.alloc(115 - 2 - 32 - 16 - 16);
        const hello = Buffer.concat([helloHeader, clientPublicRaw, clientNonce, cookieZeros, helloPadding]);

        let waiting = receive(socket, 5000);
        await send(socket, hello);
        let response = await waiting;
        let cookie;
        if (response[0] === RETRY && response.length === 18) {
            cookie = response.subarray(2);
            waiting = receive(socket, 5000);
            await send(socket, Buffer.concat([
                helloHeader,
                clientPublicRaw,
                clientNonce,
                cookie,
                helloPadding
            ]));
            response = await waiting;
        }
        if (response.length !== 115 || response[0] !== HELLO_REPLY || response[1] !== VERSION) {
            throw new Error('MeshRelay returned an invalid handshake reply');
        }

        const slot = response[2];
        const serverEphemeralRaw = response.subarray(3, 35);
        const receivedServerKey = response.subarray(35, 67);
        const serverNonce = response.subarray(67, 83);
        const tag = response.subarray(83, 115);
        if (!timingSafeEqual(hash(receivedServerKey), pinnedServerFingerprint)) {
            throw new Error('MeshRelay server identity did not match the configured key');
        }

        const serverEphemeralPublic = x25519Public(serverEphemeralRaw);
        const serverStaticPublic = x25519Public(receivedServerKey);
        const dhEphemeral = diffieHellman({ privateKey: x25519Private(clientPrivateRaw), publicKey: serverEphemeralPublic });
        const dhIdentity = diffieHellman({ privateKey: x25519Private(clientPrivateRaw), publicKey: serverStaticPublic });
        const th1 = hash(
            Buffer.from('MRS1-th1', 'ascii'),
            clientPublicRaw,
            clientNonce,
            serverEphemeralRaw,
            receivedServerKey,
            serverNonce
        );
        const prk = hmac(Buffer.from('MRS1', 'ascii'), Buffer.concat([dhEphemeral, dhIdentity]));
        const tagKey = expand(prk, 'MRS1 hs tag', th1);
        const expectedTag = hmac(tagKey, th1);
        if (!timingSafeEqual(tag, expectedTag)) throw new Error('MeshRelay server handshake proof failed');

        const credentialHash = createHash('sha256').update(credential, 'utf8').digest('hex');
        const salt = hash(Buffer.from('MRS1-salt', 'ascii'), receivedServerKey, Buffer.from(cleanUsername, 'utf8'));
        const saltedPassword = pbkdf2Sync(Buffer.from(credentialHash, 'ascii'), salt, 100000, 32, 'sha256');
        const clientKey = hmac(saltedPassword, Buffer.from('Client Key', 'ascii'));
        const storedKey = hash(clientKey);
        const serverKey = hmac(saltedPassword, Buffer.from('Server Key', 'ascii'));
        const authMessage = hash(Buffer.from('MRS1-auth', 'ascii'), th1, Buffer.from(cleanUsername, 'utf8'));
        const signature = hmac(storedKey, authMessage);
        const proof = Buffer.allocUnsafe(32);
        for (let i = 0; i < 32; i += 1) proof[i] = clientKey[i] ^ signature[i];

        const authBody = Buffer.concat([
            putString(cleanUsername),
            putString(cleanAgency),
            Buffer.from([0]),
            proof,
            putString('gateway-app')
        ]);
        const authNonce = randomBytes(12);
        const hsC2S = expand(prk, 'MRS1 hs c2s', th1);
        const authCiphertext = seal(hsC2S, authNonce, authBody, th1);
        const authPacket = Buffer.concat([
            Buffer.from([AUTH, VERSION, slot]),
            clientPublicRaw,
            clientNonce,
            authNonce,
            authCiphertext
        ]);

        waiting = receive(socket, 8000);
        await send(socket, authPacket);
        const authReply = await waiting;
        if (authReply[0] !== AUTH_REPLY || authReply.length < 30) {
            throw new Error('MeshRelay returned an invalid authentication reply');
        }
        const th3 = hash(
            Buffer.from('MRS1-th3', 'ascii'),
            th1,
            authNonce,
            hash(authCiphertext)
        );
        const parsed = parseAuthReply(authReply, {
            th3,
            hsS2C: expand(prk, 'MRS1 hs s2c', th1),
            serverKey,
            authMessage
        });
        const session = new MRS1Session(
            socket,
            parsed.session,
            expand(prk, 'MRS1 data c2s', th3),
            expand(prk, 'MRS1 data s2c', th3)
        );
        keepSession = true;
        return {
            authenticated: true,
            message: parsed.message,
            deviceKey: parsed.deviceKey,
            session
        };
    } finally {
        if (!keepSession) {
            try {
                socket.close();
            } catch {
                // A failed DNS lookup or UDP connect can leave the socket unbound.
            }
        }
        // Strings cannot be overwritten in JavaScript. Callers must drop all references promptly.
    }
}
