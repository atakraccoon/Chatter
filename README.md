# Chatter for CloudTAK

Chatter connects CloudTAK to MeshRelay push-to-talk voice. It has two parts: a
runtime plugin uploaded in CloudTAK and a small gateway installed beside your
server. The same plugin is intended for CloudTAK web and the stock iOS and
Android apps.

**Status:** initial public beta. CloudTAK 14.10.0 is the development baseline.
Fresh installs, updates, two-way audio, and behavior in the stock iOS and
Android apps are still being tested; compatibility is not yet verified. The
beta has not had an independent security audit. See [CODE_REVIEW.md](CODE_REVIEW.md).

> **dev.8 issue:** A fresh gateway can reject **Save Chatter settings** with a
> message about an enrollment URL even though organization sign-in is hidden.
> The fix is included in dev.9 and this beta; see [Troubleshooting](TROUBLESHOOTING.md#administrator-settings-will-not-save-on-a-fresh-dev8-gateway).

## Start here

| I want to… | Guide |
| --- | --- |
| Install Chatter on an InfraTAK server | [Installation and updates](INSTALL.md) |
| Print a short installation and testing guide | [Quick start (PDF)](docs/Chatter-Quick-Start.pdf) |
| Configure MeshRelay and Chatter sign-in options | [Administrator guide](ADMIN-GUIDE.md) |
| Sign in, talk, switch channels, or change audio | [User guide](USER-GUIDE.md) |
| Diagnose an installation, sign-in, or audio problem | [Troubleshooting](TROUBLESHOOTING.md) |
| Set up the InfraTAK Caddy route manually | [Caddy route guide](INFRATAK-CADDY.md) |
| Build, test, or prepare a release | [Development](DEVELOPMENT.md) · [Release checklist](RELEASING.md) |
| Contribute or inspect technical details | [Contributing](CONTRIBUTING.md) · [Session contract](server/SESSION-CONTRACT.md) · [Codec provenance](docs/CODEC-PROVENANCE.md) |

## What you need

- A working CloudTAK server, an administrator account, and an HTTPS address
  reachable by users. Each Chatter user still signs in to CloudTAK.
- MeshRelayServer and an account or a configured MeshRelay web guest event.
- An Ubuntu/InfraTAK host running CloudTAK, MeshRelay, Docker Compose, and
  systemd Caddy on the same machine for the guided installation described here.
- SSH and `sudo` access for the guided gateway installation. The installer can
  add the Caddy route after showing it and receiving your confirmation.

Chatter's runtime installation does not rebuild CloudTAK or modify
MeshRelayServer. TAK Portal Marketplace support is a future goal; Chatter is not
currently available through that marketplace.

## Downloads

When a version is available, get matching files from the repository's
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
authenticate files if both the file and its checksum are replaced.

## Features and current limits

Chatter offers MeshRelay account sign-in and administrator-configured guest
events, voice channels, a push-to-talk control, and microphone and output
choices where the device supports them. Guest events are guest access to
MeshRelay; they do not bypass the CloudTAK login.

Organization/Authentik sign-in is hidden while enrollment problems are being
resolved. Existing gateway code and saved settings remain in place; hiding the
UI does not block direct backend requests. Keep CloudTAK open during voice use.
Screen-off listening, background receive audio, and Bluetooth hardware PTT are
not established capabilities of the stock apps. See the [user guide](USER-GUIDE.md)
for microphone and connection status, interruptions, and sign-out.

## Security and license

Protect the gateway data volume, device credentials, CloudTAK tokens, and guest
invite URLs. Report security concerns privately using [SECURITY.md](SECURITY.md).

Chatter's original code is Copyright © 2026 Camden Bell (ATAK Raccoon) and is
licensed under [AGPL-3.0-only](LICENSE). Third-party notices and unresolved
release checks are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
