# CloudTAK Chatter

Chatter is a build-time CloudTAK plugin scaffold for MeshRelay push-to-talk. Its CloudTAK plugin entry is at the repository root as required by CloudTAK's plugin discovery (`app/plugins/<plugin>/index.ts`).

## MVP status

The MVP currently provides the CloudTAK menu route and the separate MeshRelay agency, username, and password sign-in screen. The sign-in controls are intentionally disabled: MeshRelayServer v4.20 documents regular phone-client sign-in over its MRS1 UDP protocol, while its browser WebSocket is the guest-event flow. The plugin cannot directly open UDP, and this repository does not yet contain an authenticated browser gateway or audio path. Do not treat this UI as a working voice client.

MeshRelay's guest browser page is not the chosen login flow. Directory-synced TAK Portal phone accounts also do not have a password, so a password-based pilot needs a locally managed MeshRelay phone account unless the provisioning design changes.

## Files

- `index.ts`: CloudTAK plugin entry, menu and route lifecycle.
- `lib/VoicePanel.vue`: Chatter sign-in/status screen.
- `server/SESSION-CONTRACT.md`: requirements for the future authenticated browser transport.
- `BUILD.md`: CloudTAK rebuild and private GitHub access guidance.

## Local type check

This plugin expects to be checked from a sibling CloudTAK checkout, since `@tak-ps/cloudtak` is a local file dependency:

```sh
cd cloudtak-chatter
npm install
npm run check
```

## Deploy

CloudTAK compiles plugins into the API/web image at build time. Follow [BUILD.md](BUILD.md) to add this repository to `WEB_PLUGINS` and rebuild the `api` image. Pin a production build to a tag or commit instead of relying on the repository's moving default branch.

CloudTAK references:

- [Building CloudTAK Plugins](https://docs.cloudtak.io/plugin/)
- [CloudTAK Deploy: Building with plugins](https://docs.cloudtak.io/deploy/)

MeshRelay references:

- [v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [v4.20 web guest flow](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [v4.20 credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
