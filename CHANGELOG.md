# Changelog

## 0.3.0-beta.2

- Update the gateway's locked WebSocket dependency to `ws` 8.23.4, which
  includes upstream denial-of-service fixes. The earlier beta.1 candidate
  was withdrawn before public availability.
- Carry forward the release preparation and functionality described below.

## 0.3.0-beta.1 (private candidate)

- Prepare the first public beta of the CloudTAK runtime plugin and guided
  MeshRelay gateway installer, with administrator, user, installation, update,
  and troubleshooting guides.
- Prevent a MeshRelay success message from exposing a device credential to
  the client. Regression coverage exercises a saved-device connection.
- Bound concurrent HTTP sign-ins and pending account sessions to reduce resource
  exhaustion; operators should still use suitable proxy protections.
- Specify the expected authentication-tag length for encrypted device state
  and MeshRelay packets, matching the existing protocol and cookie format.
- Update the gateway's pinned BusyBox packages and remove npm and Yarn from the
  running image after installation. Review scans covered x86-64 and ARM64.
- Record source, license notices, SHA-256 hashes, and byte-for-byte rebuilds
  for both WebAssembly modules in the bundled Opus decoder.

Clean-server installation and update tests and real two-way iOS/Android audio
tests are still underway. Organization sign-in is hidden, and screen-off audio
and hardware Bluetooth PTT are not established features of the stock apps.

## Unreleased: 0.3.0-dev.9

- Fix a fresh gateway rejecting administrator settings when a hidden
  organization-sign-in flag is on but its enrollment URL is empty. Preserve
  existing organization settings and keep that sign-in option hidden.
- Include the installation, administrator, user, Caddy, and troubleshooting
  guides in the guided installer package.
- Add a three-page printable quick start and link the guides from the README.

The fix is covered by automated gateway tests and still requires fresh-server,
upgrade, and mobile audio testing before public release. CI also exercises a
Docker update from the dev.8 gateway with preserved settings and a mocked
CloudTAK administrator profile.

## Unreleased: 0.3.0-dev.8

- Add a guided update for previously guided gateway installations. The updater
  builds the replacement first, copies and verifies gateway data to a new Docker
  volume, and retains the original volume for recovery. It leaves the Caddy route
  in place and offers to restore the prior gateway if an update is interrupted.
- Limit concurrent WebSocket connections to reduce resource exhaustion before
  clients authenticate. The default limit is 256 and can be configured on the
  gateway; it is not a substitute for broader rate limiting.
- Clarify that CloudTAK plugin updates should remove the previous plugin record
  before uploading the matching archive.
- Lock and inventory the runtime build dependencies, record missing upstream
  license files, and package pinned decoder and libopus source snapshots in CI.
- Pin the gateway's multi-platform Node/Alpine base image by digest.
- Expand the installation, administrator, user, Caddy, and troubleshooting
  guides and link them from the README. Document the confirmed fresh-dev.8
  settings-save issue while a fix is prepared.

The update is a development candidate. Automated tests cannot establish a
successful migration on every host or replace the device tests below.

## Unreleased: 0.3.0-dev.7

- Prepare a runtime plugin candidate for CloudTAK 14.10.0 and its stock mobile apps.
- Hide organization sign-in and its administrator controls in the runtime UI;
  preserve existing backend functionality and saved configuration for future work.
- Recheck the CloudTAK session periodically during connected voice sessions;
  reject a session when CloudTAK reports the token invalid or the identity changes.
  A rejected session stops automatic reconnection and closes microphone access.
- Package the matching runtime archive with the guided gateway installer and
  include license notices and runtime source inputs.
- Document installation, troubleshooting, privacy and beta limitations.

This candidate has local automated test coverage but has not yet been verified
end-to-end on a fresh installation and both stock mobile apps. It is not a final
public beta release. An unavailable CloudTAK API is retried, so disconnect is
not guaranteed until CloudTAK responds that the session is invalid.

## Earlier development builds

The earlier build-time plugin and runtime dev.1–dev.5 prototypes implemented
MeshRelay account and guest voice, PTT, channels, administrator configuration,
audio controls and mobile UI testing. Those builds were development artifacts,
not published stable releases.
