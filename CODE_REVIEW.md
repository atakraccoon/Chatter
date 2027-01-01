# Security and compatibility notes

Chatter 0.5.0 is in active development and has not been independently audited
or fully validated across devices and network configurations. A passing local
health check does not establish that sign-in, channel access, or voice works
end to end.

## What has and has not been checked

- Earlier development versions were used for an InfraTAK fresh installation,
  a guided gateway update, guest events, desktop web, Android, and iPadOS.
  A guest WebSocket reverse-proxy route had to be added during the fresh install.
  These earlier results do not by themselves verify every path in 0.5.0.
- Automated checks on the 0.4.0-dev.2 candidate covered the CloudTAK 14.10
  build, a stock MeshRelayServer 4.19 binary, Chromium-produced Opus audio,
  and phone browser layouts in a simulated CloudTAK shell. They are not a
  substitute for an end-to-end test on a physical device.
- A MeshRelay account previously received audio but could not transmit to an
  Android MeshRelay client on one installation. Account sign-in subsequently
  worked, but account transmit to that client has not been confirmed with the
  final 0.5.0 build. A simulation showed that dropping large UDP packets can
  cause similar symptoms; it did not establish that installation's cause.
- The updated phone web panel has not been confirmed on a physical phone with
  the final build. An actual iPhone has not been tested. iPadOS results are not
  an iPhone compatibility claim.
- The earlier report of a disconnect while enabling account audio was not
  reproduced in a controlled test; its underlying cause remains unconfirmed.
  For a password-only session with no saved device credential, Chatter now
  stops the microphone and requests sign-in after a disconnect.
- In browsers without a supported Opus encoder, account audio falls back to
  larger PCM packets, which can still be affected by a size-sensitive path.
  Screen-off receive, background audio, and Bluetooth hardware PTT are not
  established capabilities.

## Access and privacy

- Users sign in to CloudTAK before using Chatter. The gateway checks CloudTAK
  sessions and verifies system-administrator access for administrator settings.
- During voice, the gateway periodically rechecks the CloudTAK token. It closes
  the session on an explicit authentication rejection or identity change; it
  retries temporary API failures. A stateless token can remain valid until it
  expires. Test logout and token-expiry behavior in your deployment.
- Organization/Authentik sign-in is hidden in the beta. Its backend routes and
  saved settings remain present, so hiding the UI is not a security boundary.
- Guest-event links and the key protecting saved device credentials are stored
  in the gateway volume. Protect the volume and its backups.
- A disconnected voice session does not always mean the microphone has stopped.
  Users can turn it off or sign out; see the [user guide](USER-GUIDE.md).
- The gateway limits concurrent connections, HTTP sign-ins, and pending account
  sessions. Those global limits do not replace per-client rate limits, proxy
  protections, or load testing.

## Review and dependency notes

The beta review removed an upstream success message from the client response
because it could contain a MeshRelay device credential. It also added sign-in
resource limits and explicit authentication-tag lengths. The gateway uses
`ws` 8.23.4, which includes fixes for published denial-of-service issues in
earlier versions. Tests cover these changes with simulated services; see the
repository's GitHub Actions results for the checks run on a particular commit.

On December 29, 2026, an image scan of the beta gateway reported no medium,
high, or critical findings for the tested x86-64 and emulated ARM64 images.
A source scan was reviewed for fixed HTML, an XML escaping helper, and a
loopback health-check URL; the scanner only partially parsed the vendored puff
C source. Secret-pattern scans found no recognized matches in the checked
source and reachable history. These checks are point-in-time aids, not proof
that the software or its dependencies are free of vulnerabilities.

The two bundled WebAssembly modules were rebuilt byte for byte from pinned
upstream source; see [codec provenance](docs/CODEC-PROVENANCE.md). The beta's
offline bundle and its notices are described in
[third-party notices](THIRD-PARTY-NOTICES.md). The optional official builder
has separate unresolved notice questions, and anyone distributing a built
gateway image should review its image-specific notices and source obligations.

For current installation limits and help, see the [README](README.md) and
[Troubleshooting](TROUBLESHOOTING.md). To report a vulnerability privately,
see [SECURITY.md](SECURITY.md).
