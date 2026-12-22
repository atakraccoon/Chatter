# CloudTAK Chatter project scope

## Goal

Provide MeshRelay push-to-talk voice inside CloudTAK with a short sign-in flow for directory-synced accounts. Users authenticate through MeshRelay's OIDC-backed self-enrollment page. MeshRelay matches the verified OIDC subject (`sub`) to its directory-synced account and issues a one-time device code. The gateway exchanges that code through MRS1, stores the resulting MeshRelay device key in an encrypted browser cookie, and keeps the authenticated voice session open.

CloudTAK's OIDC session is not used as MeshRelay authorization. Chatter never collects an Authentik password and never passes an Authentik bearer token to MeshRelay. MeshRelay remains authoritative for account identity, channel access, and talk-floor control.

## Sign-in and transport

The MeshRelay `/enroll` page authenticates the user with OIDC, resolves the verified subject to the MeshRelay account, and issues a single-use QR/device code. The Chatter MeshRelay patch adds a user-triggered **Continue to Chatter** action that sends the code to a same-origin callback through a URL fragment. The callback removes the fragment from browser history before sending it to the gateway. The gateway verifies the pinned MeshRelay identity, exchanges the one-time code through MRS1, and saves the device key in an AES-GCM encrypted, `HttpOnly`, `Secure`, `SameSite=Strict` cookie for 30 days.

The browser connects to the gateway over same-origin WSS. MeshRelay permissions and channel membership remain in effect. The gateway joins channel 1, displays allowed channels, supports channel switching, requests the MeshRelay floor, and relays audio. Chatter reads `tak_callsign` from the CloudTAK profile settings. Changes are applied to the active MeshRelay session and the current channel is restored; MeshRelay validates callsign ownership.

## Current implementation

- CloudTAK plugin: OIDC-backed MeshRelay enrollment handoff, saved browser device, CloudTAK profile callsign sync, channels, microphone, and PTT UI.
- Gateway: MRS1 device-key authentication, server-fingerprint pinning, encrypted device cookie, channel and floor operations, audio relay.
- MeshRelay v4.20.0: patch in `meshrelay/` to hand the user-consented one-time code back to Chatter.
- Deployment docs: gateway configuration, proxy routes, MeshRelay integration, and CloudTAK build instructions.

## Constraints and open items

- Each account must be linked to the OIDC subject MeshRelay uses for directory sync. The system must not match by email, display name, or username.
- MeshRelay self-enrollment must be enabled globally and for the account's agency. Account policy, including guest/admin exclusions and first-phone-only mode, still applies.
- The encrypted device cookie lasts 30 days on that browser. On shared machines, users must sign out before handing the browser to another CloudTAK user. CloudTAK user switching is not automatically bound to MeshRelay device identity.
- The MeshRelay handoff patch targets v4.20.0. Confirm/apply an equivalent change when upgrading MeshRelayServer.
- Incoming Opus playback depends on WebCodecs. Browser and OS rules may suspend background audio or microphone capture. Chatter releases PTT on page hide/focus loss; reliable background PTT needs a native/platform integration.
- Validate multi-browser/device behavior against the deployed server and agency policies before public release.

## References

- [MeshRelayServer v4.20 self-enrollment](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SELF_ENROLL.md)
- [MeshRelayServer v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [MeshRelayServer v4.20 stored credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
