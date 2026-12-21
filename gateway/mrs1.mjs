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
    return createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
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
    return { session, message };
}

/** Performs the MRS1 regular-phone password sign-in and returns no password or verifier. */
export async function authenticate({ host, port, serverFingerprint, agency, username, password }) {
    const cleanAgency = validateLoginField(agency, 'agency', 128);
    const cleanUsername = validateLoginField(username, 'username', 128);
    if (typeof password !== 'string' || password.length === 0 || Buffer.byteLength(password, 'utf8') > 1024) {
        throw new Error('Enter a valid MeshRelay password');
    }
    if (!/^[0-9a-fA-F]{64}$/u.test(serverFingerprint)) {
        throw new Error('MeshRelay server fingerprint is not configured correctly');
    }

    const pinnedServerFingerprint = Buffer.from(serverFingerprint, 'hex');
    const socket = dgram.createSocket('udp4');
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

        const passwordHash = createHash('sha256').update(password, 'utf8').digest('hex');
        const salt = hash(Buffer.from('MRS1-salt', 'ascii'), receivedServerKey, Buffer.from(cleanUsername, 'utf8'));
        const saltedPassword = pbkdf2Sync(Buffer.from(passwordHash, 'ascii'), salt, 100000, 32, 'sha256');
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
        return { authenticated: true, message: parsed.message };
    } finally {
        // The first gateway slice validates sign-in only; it does not keep a MeshRelay voice session open.
        try {
            socket.close();
        } catch {
            // A failed DNS lookup or UDP connect can leave the socket unbound.
        }
        // Strings cannot be overwritten in JavaScript. Callers must drop all references promptly.
    }
}
