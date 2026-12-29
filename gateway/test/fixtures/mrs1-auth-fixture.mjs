export async function authenticate({ agency, username, credential }) {
    if (agency !== 'TEST' || username !== 'mesh-user' || !['one-time-code', 'account-password'].includes(credential)) {
        throw new Error('Fixture rejected the credential.');
    }
    return {
        deviceKey: credential === 'one-time-code' ? 'ab'.repeat(32) : undefined,
        session: { async close() {}, async send() {} }
    };
}

export function validateCallsign(value) { return value; }
export function createAudioPacket() {}
export function createFloorRequestPacket() {}
export function createHeartbeatPacket() {}
export function createJoinPacket() {}
export function parseAudioPacket() {}
export function parseChannelNames() {}
export function parseFloorPacket() {}
export function parseServerNotice() {}
