# Security and compatibility notes

Chatter 0.3.0-beta.2 is a beta, not an independently audited or fully validated
release. Automated tests cover package checks, the CloudTAK 14.10 build, gateway
behavior with simulated services, and a Docker-based guided update and recovery.
Clean-server installation, live gateway updates, and two-way audio in the stock
iOS and Android apps are still being tested. A passing local health check does
not establish that sign-in, channel access, or voice works end to end.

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
