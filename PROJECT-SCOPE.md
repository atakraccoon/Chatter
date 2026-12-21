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
- The current plugin is an early UI/session scaffold. It does not send audio, connect to MeshRelayServer, or install an API route.

## MeshRelay login and browser transport

The regular MeshRelay client signs in with a phone account's agency, username, and credential. MeshRelayServer v4.20 uses its MRS1 secure client protocol over UDP port 5000; the protocol authenticates a password through a proof exchange and verifies the server identity. This is distinct from a MeshRelay dashboard login and from the browser guest event.

The deployed browser guest flow uses `/guest#<event-code>` and `/ws/guest`. It asks for an event code and display name, gives access only to event channels, and does not authenticate a phone account. It also cannot be embedded by CloudTAK. Keep it as a verified transport smoke test, not the production login.

There are two implementation constraints to resolve:

1. **The directory-synced accounts currently have no password.** MeshRelay's Authentik/TAK Portal sync creates phone accounts with no password, and the server refuses to set a password on a directory-managed account. Those accounts can be enrolled by one-time QR/device key, but they cannot use the requested username/password login as currently provisioned. The initial password-login pilot therefore needs a locally managed MeshRelay phone account with a password, or a different account-provisioning decision.
2. **A browser cannot connect to the regular UDP client endpoint.** MeshRelayServer documents the authenticated phone protocol over UDP and the separate guest-only browser WebSocket. The Voice plugin needs an authenticated browser transport or a small gateway that accepts the plugin's secure browser connection and speaks the regular MRS1 client protocol to MeshRelayServer. MeshRelay v4.20 does not document such an authenticated browser endpoint today.

The plugin must show a separate MeshRelay sign-in and must not use a dashboard session, guest event code, auto-authorization, or CloudTAK OIDC as voice credentials. The MeshRelay password must not be saved to browser storage, logs, or source; the eventual gateway/client design must define how it is handled only for sign-in and cleared afterward.

## First release scope

- Add a CloudTAK Voice screen with MeshRelay agency, username, and password sign-in fields, channel/status information, and hold-to-talk controls.
- Authenticate as a regular MeshRelay phone client, then connect through the browser-compatible voice transport selected for the implementation.
- Handle microphone permission, connect/reconnect, PTT press/release, busy/floor state, and disconnect cleanup.
- Let MeshRelayServer enforce account status, channel permissions, and one-talker floor control.
- Do not depend on CloudTAK OIDC, dashboard OIDC, or automatic identity bridging.
- Keep the project private during development, then prepare it for the user's intended public GitHub release after validation. Verify that the InfraTAK build can retrieve the private repo, and keep credentials out of source and Git history.

## Work sequence

1. Set up a pilot MeshRelay phone account with a password, or choose another provisioning model. Current TAK Portal directory-synced accounts cannot authenticate with a password.
2. Choose the browser transport: add a supported authenticated browser client path to MeshRelayServer, or build a gateway that performs the regular MRS1 UDP client sign-in and relays voice to the browser.
3. Implement the plugin's separate MeshRelay credential form and connect/reconnect lifecycle. Do not persist the password.
4. Package the plugin and any private server-side changes for the InfraTAK-managed build. Verify how that build retrieves a private GitHub repo before deployment, then document update/reapplication steps.

## Open decisions

- Whether the first pilot can use a locally managed MeshRelay phone account with a password, separate from the directory-synced TAK Portal accounts.
- Whether the browser-compatible authenticated transport belongs in MeshRelayServer or in a sidecar gateway.
- How to securely pass credentials from the plugin to that transport without retaining them after sign-in.
- Which MeshRelay channels should be visible to each account, and which accounts may transmit.
- Exact browser/mobile support requirements, including background behavior on mobile.

## Current plugin scaffold

- `index.ts`: CloudTAK plugin menu and route entry, at the repository root for build-time plugin discovery.
- `lib/VoicePanel.vue`: regular MeshRelay agency, username, and password sign-in/status screen. Controls are disabled until the authenticated browser transport exists.
- `BUILD.md`: CloudTAK rebuild instructions and private GitHub access checks.
- `server/SESSION-CONTRACT.md`: proposed regular-client login and browser-transport requirements; no endpoint is installed.

No audio path, authenticated browser transport, login route, or production session issuer is implemented yet.

## References

- [MeshRelay Android client](https://github.com/RyanR3/MeshRelay)
- [MeshRelayServer v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [MeshRelayServer v4.20 stored credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
- [MeshRelayServer v4.20 Authentik directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [MeshRelayServer v4.20 web guest flow](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [MeshRelayServer v4.20 account and identity model](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/IDENTITY.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
