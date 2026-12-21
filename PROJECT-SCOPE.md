# CloudTAK Chatter

## Project status

**Active project.** Voice is the current priority. Offline PLI backfill has been split into a separate parked project and is not part of this implementation.

## Goal

Add push-to-talk voice to CloudTAK using the MeshRelayServer already included in the InfraTAK deployment. Voice uses a separate, explicit MeshRelay **phone-client** sign-in: users enter their MeshRelay agency, username, and password. CloudTAK sign-in and MeshRelay dashboard sign-in do not automatically authorize voice. MeshRelayServer remains responsible for account/channel authorization, voice routing, and talk-floor control.

**Voice backend decision: MeshRelayServer, not MediaMTX.** The deployment is running MeshRelayServer v4.20. Keep v4.20 for now; no verified compatibility issue requires a downgrade to InfraTAK's v4.16 default.

## Deployment facts and current setup checks

- User-confirmed baseline: InfraTAK v10.5.0-alpha, CloudTAK v14.10.0, and Authentik v2026.8.7 are running on the Ubuntu VM.
- CloudTAK: `https://map.example.org/`. MeshRelayServer: `https://meshrelay.example.org/`.
- MeshRelayServer v4.20 is running. InfraTAK currently deploys v4.16, so record/preserve the manual v4.20 choice when InfraTAK updates or reinstalls MeshRelay.
- MeshRelay directory sync is working for users created in TAK Portal. One unlinked agency notice for infrastructure/web-admin/Authentik accounts is known and intentionally out of scope; do not troubleshoot it as part of this project.
- MeshRelay browser guest events are confirmed working end to end, including browser PTT. This proves the guest transport only; it is not regular account sign-in.
- CloudTAK first setup used a TAK Server username and password. CloudTAK OIDC is not enabled and is not a dependency for this Voice project.
- Chatter has a separate gateway that verifies a regular MeshRelay phone password through MRS1, keeps the encrypted UDP session open, joins agency channel 1, sends heartbeats, displays the agency's channel names, supports switching among listed channels, requests the MeshRelay talk floor, and relays audio. The plugin has an optional callsign, microphone permission/device picker, PCM PTT capture, and receive playback for PCM plus optional WebCodecs Opus.

## MeshRelay login and browser transport

The regular MeshRelay client signs in with a phone account's agency, username, and credential. MeshRelayServer v4.20 uses its MRS1 secure client protocol over UDP port 5000; the protocol authenticates a password through a proof exchange and verifies the server identity. This is distinct from a MeshRelay dashboard login and from the browser guest event.

The deployed browser guest flow uses `/guest#<event-code>` and `/ws/guest`. It asks for an event code and display name, gives access only to event channels, and does not authenticate a phone account. It also cannot be embedded by CloudTAK. Keep it as a verified transport smoke test, not the production login.

Current implementation constraints:

1. **The directory-synced accounts currently have no password.** MeshRelay's Authentik/TAK Portal sync creates phone accounts with no password, and the server refuses to set a password on a directory-managed account. Those accounts can be enrolled by one-time QR/device key, but they cannot use the requested username/password login as currently provisioned. The initial password-login pilot therefore needs a locally managed MeshRelay phone account with a password, or a different account-provisioning decision.
2. **A browser cannot connect to the regular UDP client endpoint.** MeshRelayServer documents the authenticated phone protocol over UDP and the separate guest-only browser WebSocket. Chatter uses a sidecar gateway for the regular MRS1 password proof, session, PTT floor requests, and audio relay.

The plugin uses a separate MeshRelay sign-in and does not use a dashboard session, guest event code, auto-authorization, or CloudTAK OIDC as voice credentials. The browser clears the password field after sending. The gateway does not persist or log credentials and requires the configured MeshRelay server fingerprint.

## First release scope

- Keep the CloudTAK Chatter screen with MeshRelay agency, username, and password sign-in fields.
- Maintain an authenticated regular MeshRelay phone session through the gateway, display agency channel names, support channel switching, and provide hold-to-talk controls.
- Handle microphone permission, connect/reconnect, PTT press/release, busy/floor state, and disconnect cleanup.
- Let MeshRelayServer enforce account status, channel permissions, and one-talker floor control.
- Do not depend on CloudTAK OIDC, dashboard OIDC, or automatic identity bridging.
- Keep the project private during development, then prepare it for the user's intended public GitHub release after validation. Verify that the InfraTAK build can retrieve the private repo, and keep credentials out of source and Git history.

## Work sequence

1. Set up a locally managed MeshRelay phone account with a password for the pilot. Chatter does not use or change TAK Portal directory sync.
2. Maintain the regular MRS1 session over WSS, join agency channel 1, display agency channel names, and switch among listed channels. This slice is implemented.
3. Add audio, floor control, connect/reconnect, and disconnect behavior. This slice is implemented; verify it on the VM/browser/device matrix. Do not persist the password.
4. Package the plugin and gateway for the InfraTAK-managed build. Verify the private GitHub clone, deploy the gateway, and document exact update/reapplication steps.

## Open decisions

- Which MeshRelay channels should be visible to each account, and which accounts may transmit.
- Validate incoming Opus playback on each target browser. WebCodecs support varies; the plugin shows a warning when it cannot decode an incoming Opus frame.
- Browser background and lock-screen behavior cannot be guaranteed for a web app. PTT releases on page hide or focus loss; reliable background PTT would need a native or platform-specific integration.
- Confirm multiple simultaneous browser/device sessions against the deployed MeshRelay account and floor settings. The gateway keeps independent sessions and delegates arbitration to MeshRelay.

## Current plugin scaffold

- `index.ts`: CloudTAK plugin menu and route entry, at the repository root for build-time plugin discovery.
- `lib/VoicePanel.vue`: regular MeshRelay credentials, optional callsign, live status, channel list/switching, microphone permission/device selection, and hold-to-talk.
- `lib/ptt-audio.ts` and `public/chatter/ptt-audio-worklet.js`: capture, 20 ms PCM frame conversion, playback buffering, and optional WebCodecs Opus receive support.
- `gateway/`: MRS1 WebSocket gateway with a pinned server fingerprint, encrypted UDP session, channel joins, heartbeats, floor control, and audio relay.
- `BUILD.md`: CloudTAK rebuild instructions and private GitHub access checks.
- `server/SESSION-CONTRACT.md`: login/transport contract and current gateway behavior.

The gateway keeps the MRS1 session open, joins wire channel 0 (MeshRelay channel 1), displays the agency's channel names, can JOIN another listed channel, requests floor control before transmitting, and relays voice packets. The browser microphone permission is requested after a click. The gateway's `/chatter/ws` endpoint must be deployed behind the CloudTAK HTTPS origin. Hidden-page or lock-screen capture depends on browser and device policy; Chatter releases PTT on page hide or focus loss.

## References

- [MeshRelay Android client](https://github.com/RyanR3/MeshRelay)
- [MeshRelayServer v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [MeshRelayServer v4.20 stored credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
- [MeshRelayServer v4.20 Authentik directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [MeshRelayServer v4.20 web guest flow](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [MeshRelayServer v4.20 account and identity model](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/IDENTITY.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
