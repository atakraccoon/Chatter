# CloudTAK Chatter

Chatter is a CloudTAK plugin plus a small gateway for MeshRelay voice. CloudTAK compiles the plugin at build time. The gateway runs next to CloudTAK and can connect to a MeshRelay server on another machine.

## Sign-in options

The CloudTAK system administrator configures Chatter inside its panel. Operators see only the options enabled there:

| Operator option | What happens |
| --- | --- |
| MeshRelay agency, username, and password | Gateway verifies the MeshRelay account over MRS1 and discards the password after login. |
| Authentik organization sign-in | Browser opens MeshRelay's `/enroll` flow; Authentik credentials stay on the identity provider page. A one-time code links the MeshRelay device to the CloudTAK account. |
| Guest event | Operator chooses an admin-configured guest event. Chatter uses the server's selected callsign policy. MeshRelay controls the event's available channels and guest rules. |

Account device credentials are saved in encrypted per-CloudTAK-user browser cookies. The gateway stores administrator settings and its cookie-encryption key in a persistent Docker volume. Guest invitation URLs are bearer links and stay in that gateway volume; the public Chatter config returns only event IDs and labels.

## Admin setup at a glance

### TAK Portal Marketplace package

The prepared package is in [`marketplace/tak-portal`](marketplace/tak-portal/README.md). Once the Chatter repository is public and TAK Portal's maintainers add its catalog entry, Marketplace can install the web plugin and gateway from the same Chatter ref, preserve gateway settings in a named volume, rebuild CloudTAK, and deploy the same-origin Caddy route through its **Deploy To Caddy** action. Chatter's administrator panel then configures MeshRelay and the available sign-in options.

The linked TAK Portal repository is maintained separately and currently is not writable from this GitHub connection. The catalog entry is prepared for submission; it is not a live Marketplace listing yet. The current Chatter frontend uses CloudTAK's build-time plugin API, so Marketplace installs it through the supported legacy path and rebuilds the CloudTAK API image.

### Standalone development or existing VM install

1. Add the Chatter URL to CloudTAK's `WEB_PLUGINS` value and rebuild/start the API image.
2. Run [`scripts/install-cloudtak-gateway.sh`](scripts/install-cloudtak-gateway.sh) on the CloudTAK VM. It extracts the matching gateway from the built API image and starts its separate loopback-only container. For supported systemd Caddy layouts, `--configure-caddy --caddy-site YOUR_HOST` offers to add the route after showing the exact change and asking for confirmation.
3. Sign in to CloudTAK as a system administrator and open **Chatter → Administrator → Chatter sign-in setup**.
4. Set the MeshRelay host, UDP port, and pinned server fingerprint. Add the `/enroll` URL for Authentik sign-in and MeshRelay guest invite URLs for any guest events. Enable the intended methods and save.
5. Choose whether Chatter uses each user's CloudTAK callsign or asks them for a callsign, and set the prompt shown in the latter mode.
6. Test each enabled path with a dev account and a test guest event.

The installer does not edit CloudTAK Compose files or Caddy unless its explicit Caddy option is selected and confirmed. CloudTAK's current `WEB_PLUGINS` build installs web code only; it cannot start a gateway on its own. See [`gateway/README.md`](gateway/README.md) for routing, storage, and network requirements, [`VM-DEPLOY.md`](VM-DEPLOY.md) for commands, and [`BUILD.md`](BUILD.md) for CloudTAK build and Marketplace details.

## Current voice behavior

- Authenticated MeshRelay accounts see their agency channels and can switch channels.
- Administrators can use CloudTAK callsigns or let users enter a callsign with an administrator-defined prompt.
- Microphone selection, receive playback, and hold or tap-to-toggle PTT share the same voice session.
- Guest event audio uses MeshRelay's web guest Opus protocol through the gateway proxy.
- The floating PTT can be assigned to any screen corner and supports a configurable keyboard key on a computer.
- The gateway sends WebSocket keepalives and Chatter retries a dropped session when the browser wakes or returns online. Browser and mobile operating systems can still suspend networking or audio while the screen is off; a web plugin cannot guarantee continuous lock-screen listening.

## Main files

- `index.ts`: CloudTAK menu, route, PTT map control, and keyboard shortcut.
- `lib/VoicePanel.vue`: account, guest, administrator, channel, microphone, and PTT interface.
- `lib/chatter-session.ts`: shared sign-in, channel, floor, and gateway session state.
- `lib/ptt-audio.ts` and `lib/guest-audio.ts`: regular MRS1 PCM/Opus and guest Opus audio clients.
- `public/chatter/ptt-audio-worklet.js`: microphone capture and playback worklet.
- `gateway/`: account verification, admin settings, encrypted device cookies, MRS1, and guest WebSocket proxy.
- `meshrelay/`: v4.20 OIDC self-enrollment handoff patch.

## Beta and project notices

Chatter is being prepared for an open beta. Before using it with operational
accounts, pin a tested Chatter commit or release tag, keep the gateway's
persistent data volume backed up, and use test accounts for first-time setup.
Browser lock-screen audio is still subject to browser and operating-system
limits.

The repository does not yet declare a license for Chatter. The maintainer will
add a root `LICENSE` after choosing one. Current direct dependency and upstream
project notices are listed in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the branch and pull-request flow,
and [`SECURITY.md`](SECURITY.md) for private vulnerability reporting. Pull
requests run the package checks and a CloudTAK 14.10 compatibility build in
GitHub Actions.

## References

- [MeshRelayServer v4.20 self-enrollment](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SELF_ENROLL.md)
- [MeshRelayServer v4.20 directory sync](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/DIRECTORY_SYNC.md)
- [MeshRelayServer v4.20 guest events](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [CloudTAK plugin documentation](https://docs.cloudtak.io/plugin/)
- [CloudTAK deployment documentation](https://docs.cloudtak.io/deploy/)
