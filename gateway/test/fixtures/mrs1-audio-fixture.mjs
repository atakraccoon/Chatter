/* Test-only fake MeshRelay transport. It records metadata, never audio. */
import process from 'node:process';
const CHANNELS = Buffer.from([0xf1]);
const FLOOR_GRANTED = Buffer.from([0xf2]);
const FLOOR_IDLE = Buffer.from([0xf3]);
let activeCallsign = '';

export async function authenticate() {
    const session = {
        onPacket() {},
        async close() {},
        async send(packet) {
            if (packet.type === 'join') {
                activeCallsign = packet.callsign;
                queueMicrotask(() => this.onPacket(CHANNELS));
            } else if (packet.type === 'floor' && packet.priority > 0) {
                queueMicrotask(() => this.onPacket(FLOOR_GRANTED));
            } else if (packet.type === 'audio') {
                process.stdout.write(`AUDIO-FORWARDED:${packet.codec}:${packet.audioData.length}\n`);
                if (packet.audioData[0] === 1) queueMicrotask(() => this.onPacket(FLOOR_IDLE));
            }
        }
    };
    return { session, deviceKey: undefined };
}

export function validateCallsign(value) { return value; }
export function createAudioPacket(callsign, codec, audioData) { return { type: 'audio', callsign, codec, audioData }; }
export function createFloorRequestPacket(channel, callsign, priority) { return { type: 'floor', channel, callsign, priority }; }
export function createHeartbeatPacket(callsign) { return { type: 'heartbeat', callsign }; }
export function createJoinPacket(callsign, channel) { return { type: 'join', callsign, channel }; }
export function parseAudioPacket() { return undefined; }
export function parseChannelNames(packet) { return packet[0] === 0xf1 ? [{ id: 0, name: 'Test' }] : undefined; }
export function parseFloorPacket(packet) {
    if (packet[0] === 0xf2) return { type: 'floor-granted', channel: 0, username: activeCallsign, queuePosition: 0 };
    if (packet[0] === 0xf3) return { type: 'floor-idle', channel: 0 };
    return undefined;
}
export function parseServerNotice() { return undefined; }
