# CloudTAK Chatter project scope

## Goal

Provide MeshRelay push-to-talk voice inside CloudTAK, with deployment configured by a CloudTAK system administrator in the Chatter panel. Operators can use a MeshRelay account, authenticate through the MeshRelay OIDC/Authentik enrollment flow, or enter a configured guest event with a display name.

CloudTAK OIDC is not used as MeshRelay authorization. Authentik credentials remain on the identity provider page. MeshRelay continues to enforce account, channel, event, and floor permissions.

## Admin setup and deployment

The gateway runs beside CloudTAK and connects to a same-host or remote MeshRelay service. Its admin settings hold MeshRelay address, fingerprint, sign-in options, and guest invitation URLs. Settings and the cookie-encryption key persist on a gateway Docker volume.

The plugin source is built into the CloudTAK API image using `WEB_PLUGINS`. The gateway is still a separate Compose service and reverse-proxy route. A standard CloudTAK plugin clone/rebuild does not automatically install a sidecar; a truly one-button Marketplace install requires Portal orchestration for this service. The current VM workflow is documented in `VM-DEPLOY.md`.

## Current implementation

- CloudTAK plugin: system-admin settings panel, MeshRelay credentials, Authentik-backed OIDC handoff, guest event selection and name, callsign sync, channels, microphone, audio, PTT, keyboard PTT, and dock position.
- Gateway: CloudTAK session verification, server-side admin authorization, persisted settings, encrypted per-user device cookies bound to the MeshRelay host, port, and fingerprint, MRS1 account sessions, rate-limited password sign-in, and MeshRelay guest WebSocket proxy.
- MeshRelay v4.20.0: optional `Continue to Chatter` handoff patch for the OIDC enrollment page.
- Deployment docs: gateway storage, proxy routes, remote MeshRelay network requirements, and CloudTAK build instructions.

## Constraints and remaining dev-test items

- Confirm system-administrator read and save behavior against the deployed CloudTAK `/api/profile` response before wider rollout.
- Account device cookies last up to 30 days on that browser. Changing the gateway cookie key signs out saved devices; changing the MeshRelay host, port, or fingerprint invalidates saved device credentials.
- The Authentik path requires MeshRelay's self-enrollment flow and Chatter handoff script. MeshRelay must map OIDC subjects to intended directory-synced accounts.
- Guest links are bearer credentials. Protect the gateway data volume and use short-lived/test guest events for development.
- Verify the MeshRelay v4.20 guest websocket path and Opus support against the target MeshRelay server build during dev testing.
- Web browsers can pause hidden-page microphone/audio. Reliable background, lock-screen, or Bluetooth hardware PTT needs native/platform work.
- Standard Marketplace plugin builds include the plugin bundle but not the gateway sidecar. Add Portal/InfraTAK orchestration before advertising one-button production deployment.

## References

- [MeshRelayServer v4.20 self-enrollment](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SELF_ENROLL.md)
- [MeshRelayServer v4.20 directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [MeshRelayServer v4.20 guest events](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
