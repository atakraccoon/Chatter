# CloudTAK Chatter

Chatter is a CloudTAK plugin plus a small gateway for MeshRelay push-to-talk. The plugin is built from the repository root and discovers `index.ts` as required by CloudTAK. The gateway maintains MeshRelay's regular MRS1 session over UDP while the browser connects through same-origin WSS.

## Sign-in design

Users sign in on MeshRelay's OIDC-backed self-enrollment page. MeshRelay maps the verified Authentik subject to the directory-synced MeshRelay account and issues a one-time enrollment code. Chatter exchanges that code with MeshRelay, receives a device key, and saves the key in an encrypted, 30-day `HttpOnly` cookie. Chatter does not collect Authentik credentials or use an Authentik token as a MeshRelay voice credential.

The MeshRelay v4.20 handoff patch is in [`meshrelay/`](meshrelay/README.md). MeshRelay's normal account and channel permissions remain in force. The gateway needs its MeshRelay host, pinned server fingerprint, exact CloudTAK origin, enrollment URL, and a random cookie encryption key.

## MVP behavior

- Organization sign-in and one-time MeshRelay device enrollment.
- Persistent device sign-in on that browser, with an explicit sign-out control.
- Optional user-configurable callsign, validated by MeshRelay.
- Authorized agency channel list and channel switching.
- Microphone selection, audio playback, and hold-to-talk floor requests.
- Gateway-to-MeshRelay audio relay and browser-to-gateway WSS.

The Chatter side panel is arranged as a single-column phone layout at narrow widths. A small draggable **Chatter PTT** pane stays on the CloudTAK map when the side panel closes. It shares the same session as the side panel, so microphone, floor state, and sign-in remain in sync. The floating control can open the panel for sign-in, channel selection, callsign, and microphone settings.

The browser asks for microphone permission after the user clicks **Enable microphone**. It releases PTT on tab hide or focus loss. Browser and operating-system policies can suspend background audio, so dependable lock-screen PTT is not guaranteed in a web app.

## Files

- `index.ts`: CloudTAK plugin entry, menu and route lifecycle.
- `lib/VoicePanel.vue`: organization sign-in, device session, callsign, channel, microphone, and PTT controls.
- `lib/ptt-audio.ts` and `public/chatter/ptt-audio-worklet.js`: capture, resampling, playback, and optional Opus decoding.
- `gateway/`: MRS1 gateway and encrypted browser device cookie.
- `meshrelay/`: MeshRelay v4.20 handoff patch and its static enrollment script.
- `server/SESSION-CONTRACT.md`: sign-in and voice session contract.
- `VM-DEPLOY.md`: VM setup and update steps.
- `BUILD.md`: CloudTAK plugin build and private GitHub access guidance.

## Build and deploy

Follow [`BUILD.md`](BUILD.md) for the CloudTAK plugin build, [`gateway/README.md`](gateway/README.md) for gateway config and routes, and [`VM-DEPLOY.md`](VM-DEPLOY.md) for the current VM commands. Pin a production build to a release tag or commit.

## References

- [MeshRelayServer v4.20 self-enrollment](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SELF_ENROLL.md)
- [MeshRelayServer v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [MeshRelayServer v4.20 stored credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
- [MeshRelayServer v4.20 directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
