# Chatter for CloudTAK

Chatter is an **experimental runtime plugin** that connects CloudTAK users to
MeshRelay push-to-talk voice through a separate Chatter gateway. This repository
is preparing for a public beta; the current dev.8 candidate is **not yet a
verified public release**.

## What you need

- A working CloudTAK server and a CloudTAK system administrator account.
- MeshRelayServer and a test account or guest event. Chatter does not require
  modifying MeshRelayServer.
- An Ubuntu/InfraTAK host with Docker Compose, with CloudTAK and MeshRelay on
  the same host for the guided installer. A reverse proxy must route CloudTAK's
  `/chatter` and `/chatter/*` requests to the gateway.
- Desktop CloudTAK web or an official Android or iOS CloudTAK app. CloudTAK
  server 14.10.0 is the development baseline; exact app, OS, codec and server
  compatibility still needs physical-device testing.

The plugin is uploaded through CloudTAK's plugin administration; it does not
require a CloudTAK source change or rebuild. A gateway and an owner-approved
proxy route are still required. TAK Portal marketplace publication is a future
goal; a catalog entry in this repository does not make it available there.
The guided installer still requires SSH and `sudo`; it detects and updates its
own existing gateway installations while retaining the prior data volume for
rollback. Updates briefly interrupt voice and do not change Caddy.

## Downloads

When a release is published, use the repository's **Releases** page and pick
one version:

- `chatter-guided-VERSION.zip`: guided gateway installer and the matching
  CloudTAK runtime plugin archive, source inputs and license notices.
- `chatter-mobile-VERSION.tar.gz`: plugin archive alone, for a gateway already
  installed at the matching version. Upload it without extracting it.
- `SHA256SUMS`: checksums for confirming the downloaded files match the release.

A checksum detects accidental corruption; it does not authenticate a file if
an attacker can change both the download and the checksum. No release assets
are promised until they are built, tested and published. See
[INSTALL.md](INSTALL.md) and [CHANGELOG.md](CHANGELOG.md).

## What the beta does

- MeshRelay username/password and configured guest-event sign-in.
- Voice channels, foreground receive audio and push-to-talk from the panel or
  floating map control, with audio device selection where supported.
- Administrator settings for the MeshRelay endpoint, server identity,
  available sign-in methods, guest events and callsign behavior.

Organization/Authentik sign-in is **not offered by this runtime UI** while its
upstream enrollment flow is being resolved. Existing gateway code and saved
configuration remain in place; hiding the UI is not an authorization boundary.
CloudTAK and MeshRelay access policies remain important. Account and guest
features, audio codecs and button positions must be tested on each supported
device before public release. Audio must be explicitly enabled. The microphone
can remain on during a temporary disconnect while Chatter attempts to reconnect;
the panel shows its state and provides a way to turn it off. Operating systems
may suspend audio. Continuous screen-off listening and Bluetooth hardware PTT
are not promised.

## Development

The project includes a runtime plugin (`runtime/` and shared `lib/`), a gateway
(`gateway/`), a guided installer (`scripts/`), and legacy build-time components.
The latter are not the runtime installation path. See [DEVELOPMENT.md](DEVELOPMENT.md)
for build and test commands and unresolved release gates.

## Security and privacy

Treat the gateway data volume, device tokens, CloudTAK tokens and guest invite
links as sensitive. Never post them in issues. See [SECURITY.md](SECURITY.md).
The guided installer requests confirmation before adding a Caddy site include.
It does not automatically modify MeshRelay or rebuild CloudTAK.

## License and acknowledgments

Copyright © 2026 Camden Bell (ATAK Raccoon). Chatter's original code is
[AGPL-3.0-only](LICENSE). Third-party notices, licenses and outstanding source
provenance checks are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
Thanks to the CloudTAK, MeshRelayServer and InfraTAK communities.
