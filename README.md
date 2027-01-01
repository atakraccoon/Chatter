# Chatter for CloudTAK

Chatter brings MeshRelay push-to-talk voice into CloudTAK. It has two parts:
a runtime plugin uploaded to CloudTAK and a small gateway installed alongside
your server. The same plugin is intended for CloudTAK on the web and in the
stock iOS and Android apps.

**Status: active development.** CloudTAK 14.10.0 is the development baseline.
Earlier versions have been used on desktop web, Android, and iPadOS, but the
0.5.0 build has not been fully validated across devices or networks. iPhone
has not been tested, and a previously reported account-transmit issue remains
unconfirmed on its original server. Chatter has not had an independent
security audit. See [security and compatibility notes](CODE_REVIEW.md).

## Start here

| I want to… | Guide |
| --- | --- |
| Install Chatter on an InfraTAK server | [Installation and updates](INSTALL.md) |
| Print a short installation and testing guide | [Quick start (PDF)](docs/Chatter-Quick-Start.pdf) |
| Configure MeshRelay and Chatter sign-in options | [Administrator guide](ADMIN-GUIDE.md) |
| Sign in, talk, switch channels, or change audio | [User guide](USER-GUIDE.md) |
| Diagnose an installation, sign-in, or audio problem | [Troubleshooting](TROUBLESHOOTING.md) |
| Set up the InfraTAK Caddy route manually | [Caddy route guide](INFRATAK-CADDY.md) |
| Build, test, or package Chatter | [Development](DEVELOPMENT.md) · [Releasing](RELEASING.md) |
| Contribute or inspect technical details | [Contributing](CONTRIBUTING.md) · [Session contract](server/SESSION-CONTRACT.md) · [Codec provenance](docs/CODEC-PROVENANCE.md) |

## What you need

- A working CloudTAK server, an administrator account, and an HTTPS address
  reachable by users. Each Chatter user still signs in to CloudTAK.
- [MeshRelayServer](https://github.com/RyanR3/MeshRelayServer) and an account or a configured [web guest event](https://github.com/RyanR3/MeshRelayServer/blob/v4.22.0/docs/WEB_GUESTS.md).
- An Ubuntu/InfraTAK host running CloudTAK, MeshRelay, Docker Compose, and
  systemd Caddy on the same machine for the guided installation described here.
- SSH and `sudo` access for the guided gateway installation. The installer can
  add the CloudTAK route and, if needed, the MeshRelay guest WebSocket route after showing each and receiving your confirmation.

Chatter's runtime installation does not rebuild CloudTAK or modify
MeshRelayServer. TAK Portal Marketplace support is a future goal; Chatter is not
currently available through that marketplace.

## Downloads

Get matching files from the repository's
[Releases page](https://github.com/atakraccoon/Chatter/releases):

- **`chatter-guided-VERSION.zip`** — gateway installer and the matching plugin;
  start here for a new install or a guided gateway update.
- **`chatter-mobile-VERSION.tar.gz`** — plugin alone, for a matching gateway.
- **`Chatter-Quick-Start.pdf`** — a printable three-page installation and
  troubleshooting reference, also included in the guided ZIP.
- **`SHA256SUMS`** — checksums for the release downloads.
- **Upstream codec source archives** — source snapshots also included in the
  guided ZIP. See [third-party notices](THIRD-PARTY-NOTICES.md).

The [installation guide](INSTALL.md) explains how to check the download, run
the installer, and upload the plugin. Checksums detect corruption but do not
authenticate files if both the file and its checksum are replaced. The guides
on the default branch may be newer than copies included in a release ZIP.

## Features and current limits

Chatter offers MeshRelay account sign-in and administrator-configured guest
events, voice channels, a push-to-talk control, and microphone and output
choices where the device supports them. Guest events are guest access to
MeshRelay; they do not bypass the CloudTAK login.

Organization/Authentik sign-in is not offered in this beta. The gateway retains
its backend routes and saved settings; hiding the UI does not block direct
requests to those routes. Keep CloudTAK open during voice use.
Screen-off listening, background receive audio, and Bluetooth hardware PTT are
not established capabilities of the stock apps. See the [user guide](USER-GUIDE.md)
for microphone and connection status, interruptions, and sign-out.

## Security and license

Protect the gateway data volume, device credentials, CloudTAK tokens, and guest
invite URLs. Report security concerns privately using [SECURITY.md](SECURITY.md).

Chatter's original code is Copyright © 2026 Camden Bell (ATAK Raccoon) and is
licensed under [AGPL-3.0-only](LICENSE). MeshRelayServer is a separate project; see its [repository](https://github.com/RyanR3/MeshRelayServer) and [license](https://github.com/RyanR3/MeshRelayServer/blob/main/LICENSE). Third-party notices and unresolved
release checks are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
