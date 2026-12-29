export async function authenticate({ agency, username, credential }) {
    const deviceKey = 'ab'.repeat(32);
    if (agency !== 'TEST' || username !== 'mesh-user' || !['one-time-code', 'account-password', 'slow-password', deviceKey].includes(credential)) {
        throw new Error('Fixture rejected the credential.');
    }
    if (credential === 'slow-password') await new Promise((resolve) => setTimeout(resolve, 1000));
    return {
        // Simulate an upstream success message containing a sensitive device key.
        message: credential === deviceKey ? `MeshRelay signed in|devkey=${deviceKey}` : 'MeshRelay signed in',
        deviceKey: credential === 'one-time-code' || credential === deviceKey ? deviceKey : undefined,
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
