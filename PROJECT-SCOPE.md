> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](INSTALL.md).

# CloudTAK Chatter project scope

## Goal

Provide MeshRelay push-to-talk voice inside CloudTAK, with deployment configured by a CloudTAK system administrator in the Chatter panel. Operators can use a MeshRelay account, authenticate through the MeshRelay OIDC/Authentik enrollment flow, or enter a configured guest event with a display name.

CloudTAK OIDC is not used as MeshRelay authorization. Authentik credentials remain on the identity provider page. MeshRelay continues to enforce account, channel, event, and floor permissions.

## Admin setup and deployment

The gateway runs beside CloudTAK and connects to a same-host or remote MeshRelay service. Its admin settings hold MeshRelay address, fingerprint, sign-in options, and guest invitation URLs. Settings and the cookie-encryption key persist on a gateway Docker volume.

The plugin source is built into the CloudTAK API image using `WEB_PLUGINS`; that current CloudTAK plugin mechanism does not start backend services or configure proxy routes. `scripts/install-cloudtak-gateway.sh` extracts the gateway from the built API image and starts a separate sidecar with persistent storage. It leaves Caddy untouched by default; an explicit option can add a route to supported systemd Caddy layouts after showing the proposed file and waiting for operator confirmation. Containerized and custom Caddy deployments use their existing owner-approved route process.

TAK Portal's Marketplace supports the gateway Compose service and Caddy route as part of a Marketplace plugin entry. The prepared catalog entry and Compose overlay are in `marketplace/tak-portal/`; after the Chatter repository is public and the entry is added to the central TAK Portal catalog, Marketplace can install the web plugin and gateway from one pinned Chatter ref, rebuild CloudTAK, and persist gateway state in a Docker volume. The Marketplace Caddy action deploys the route as a visible separate action.

This package is prepared but not yet listed in the central Marketplace catalog. The linked TAK Portal repository is read-only from the current GitHub connection. The current CloudTAK plugin uses the build-time plugin API and therefore stays on TAK Portal's supported legacy install path; it does not claim runtime-bundle or no-rebuild behavior. Standalone development deployment remains documented in `VM-DEPLOY.md`.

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
- Run the package validation and origin-security tests before publishing a release. Then dev-test API session validation, all enabled sign-in methods, audio, PTT, persistence after gateway recreation, and both host/systemd and Docker Caddy routing.
- The repository must be public for TAK Portal's current Git clone workflow, unless the Portal team later adds a supported private-plugin credential path. The central catalog entry must be merged by a TAK Portal maintainer.
- The Marketplace package uses `chatter-gateway_chatter_gateway_data` so the existing standalone install retains its saved administrator configuration and volume-generated cookie key. A cookie key set only in an ignored standalone `.env` is not imported; affected browser devices must sign in again. Use one Chatter gateway per Docker host unless the volume naming is changed as part of a future multi-instance design.

## References

- [MeshRelayServer v4.20 self-enrollment](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SELF_ENROLL.md)
- [MeshRelayServer v4.20 directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [MeshRelayServer v4.20 guest events](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
