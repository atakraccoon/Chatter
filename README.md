# CloudTAK Chatter

Chatter is a build-time CloudTAK plugin plus a separate authentication gateway for MeshRelay push-to-talk. Its CloudTAK plugin entry is at the repository root as required by CloudTAK's plugin discovery (`app/plugins/<plugin>/index.ts`).

## MVP status

The current slice provides a CloudTAK menu route, an enabled MeshRelay agency/username/password form, and a gateway that authenticates with MeshRelayServer v4.20's MRS1 UDP protocol. It keeps the encrypted session open, joins agency channel 1, sends heartbeats, displays the agency's channel names, and lets the user switch channels. Audio and PTT are not implemented yet. The gateway must be deployed behind the CloudTAK HTTPS origin before the form can reach it.

MeshRelay's guest browser page is not the chosen login flow. Directory-synced TAK Portal phone accounts also do not have a password, so a password-based pilot needs a locally managed MeshRelay phone account unless the provisioning design changes.

## Files

- `index.ts`: CloudTAK plugin entry, menu and route lifecycle.
- `lib/VoicePanel.vue`: Chatter sign-in/status screen.
- `gateway/`: MRS1 WebSocket and encrypted UDP session gateway with deployment notes.
- `VM-DEPLOY.md`: exact deployment and repeat-update steps for this VM.
- `server/SESSION-CONTRACT.md`: gateway and future live-session requirements.
- `BUILD.md`: CloudTAK rebuild and private GitHub access guidance.

## Local type check

This plugin expects to be checked from a sibling CloudTAK checkout, since `@tak-ps/cloudtak` is a local file dependency:

```sh
cd cloudtak-chatter
npm install
npm run check
```

## Deploy

CloudTAK compiles plugins into the API/web image at build time. Follow [BUILD.md](BUILD.md) to add this repository to `WEB_PLUGINS` and rebuild the `api` image. The gateway is a separate service; see [gateway/README.md](gateway/README.md) for its config and reverse-proxy requirement. Pin a production build to a tag or commit instead of relying on the repository's moving default branch.

CloudTAK references:

- [Building CloudTAK Plugins](https://docs.cloudtak.io/plugin/)
- [CloudTAK Deploy: Building with plugins](https://docs.cloudtak.io/deploy/)

MeshRelay references:

- [v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [v4.20 web guest flow](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [v4.20 credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
