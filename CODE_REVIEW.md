# Runtime candidate review

This is a development review, not an independent audit or a declaration that
the beta is safe for production. Findings were reviewed against the local
0.3.0-dev.5 source snapshot and the private repository's accessible history.

## Addressed in the dev.7 candidate

- The guided package previously hard-coded the dev.2 archive and checksum.
  The package builder now requires matching installer and runtime versions and
  embeds the generated runtime archive's hash in the packaged installer.
- The runtime admin and user interfaces no longer show organization sign-in.
  Existing backend routes and stored settings are retained; this is a UI change,
  not a security control blocking direct calls to those routes.
- Voice connections previously checked CloudTAK authorization only at socket
  setup. The gateway now rechecks the same token every minute and closes the
  socket when CloudTAK explicitly rejects it or reports a different username.
  The runtime also clears reconnect intent on rejection, allowing the close
  handler to stop microphone access. Tests cover the monitor, client decision,
  and a mocked gateway/WebSocket revocation flow.
- The old notices omitted the `puff` decompressor and upstream worker dependency.
  The candidate includes their notices and the upstream decoder lockfile. Full
  correspondence between the WASM binary and its exact source/toolchain
  remains a release gate.

## Additional changes in the dev.8 candidate

- Guided updates check that the installed gateway and Compose layout match the
  managed installer, then build a replacement, copy and verify the stopped
  gateway's data, and retain the old volume and a recovery record. Automated
  failure and interruption tests cover the intended recovery path. A successful
  test on real deployments is still required; retained copies contain secrets.
- A configurable global cap now limits concurrent gateway WebSocket connections,
  including connections waiting to authenticate. This does not enforce per-IP
  limits or replace rate limiting and load testing.
- The gateway's Node/Alpine base is pinned to a multi-platform image digest
  verified for amd64 and arm64. Pinning prevents silent changes but also means
  base-image security updates must be reviewed and applied deliberately. The
  package metadata for both platforms and Node/npm notices are inventoried;
  individual Alpine copyright notices and source requirements need review.
- The private history-backup artifact and identified old workflow runs were
  removed after the owner downloaded the backup; a follow-up check confirmed
  they were absent. Old commit objects may still be accessible by SHA and the
  owner accepts that residual exposure.
- The runtime build dependency tree is locked and inventoried, including
  optional platform packages. Three npm packages declare a license without
  shipping a separate license file. CI packages pinned upstream decoder and
  libopus source snapshots. The pinned upstream README lists Emscripten 4.0.7,
  but the compiler used for the bundled WASM remains unverified.

## Open release gates

**High — fresh dev.8 settings save.** With a new data directory and no
organization enrollment URL, the gateway defaults a hidden organization method
to enabled. The runtime UI preserves it while hiding its controls, and the
gateway rejects the first administrator settings save. This was reproduced
against the dev.8 gateway with a mock CloudTAK system administrator. The dev.9
candidate preserves the inert setting while allowing unrelated account or guest
settings to save, and regression tests cover existing organization settings.
The fix still needs a clean-server test; see [Troubleshooting](TROUBLESHOOTING.md).

1. **High — live token revocation semantics.** If CloudTAK is temporarily
   unavailable the gateway retries rather than immediately ending voice. A
   stateless token may continue to validate after UI logout until expiry. Test
   actual logout, API failures, role changes, token renewal and transmit-stop
   behavior against CloudTAK 14.10 before choosing a deployment policy.
2. **High — repository history and privacy.** The five branch histories were
   rewritten to replace the identified deployment hostnames and personal commit
   email. The three current pull-request test merges were regenerated and their
   author and committer histories checked. Old objects may remain accessible by
   SHA and GitHub may retain cached copies; the owner accepts that residual risk.
   Check all release assets and avoid reintroducing old history from local clones.
3. **High — distribution provenance.** The runtime vendor file is a prebuilt
   decoder. Confirm exact libopus, puff, compiler and build inputs, make the
   corresponding source available, and verify the actual release artifacts
   and remaining notice provenance before claiming complete licensing coverage.
   Upstream `@tak-ps/vue-tabler` metadata says ISC while its repository license
   says MIT; confirm the exact package and obtain clarification as needed.
4. **Medium — resource limits.** WebSocket upgrades occur before CloudTAK
   authentication. The code has payload limits, an initial-message timeout,
   and a global connection cap. Test concurrent use and consider per-client
   limits and proxy/server protections before exposing a public beta.
5. **Medium — installation and device compatibility.** The dev.7 gateway,
   fresh installer, actual two-way audio and SSO-disabled UI still need testing
   with unmodified MeshRelay, CloudTAK 14.10, and stock iOS/Android clients.
   This environment cannot run the target VM or actual mobile apps. Existing
   installations need a live test of the new gateway upgrade and recovery.
6. **Medium — reproducibility and build coverage.** The release candidate uses
   an experimental Node 24 offline builder. The official plugin builder produced
   a structurally valid archive with the lockfile, but its output has not been
   tested on mobile. GitHub CI passed lint,
   type-check and build against CloudTAK 14.10's build-time plugin tree; this
   does not establish runtime behavior in the mobile apps. The pinned Docker
   base image and its operating-system dependencies still need vulnerability
   and license review before release.
7. **Medium — enrollment dependency.** Organization sign-in is hidden. The
   developer VM previously used a MeshRelay CSP patch for self-enrollment, so
   its success is not evidence that the same flow works on a stock server.

## Secret scan scope

A targeted pattern scan of candidate plaintext files and 49 unique commit diffs
across the four pre-existing branches found no recognized private-key blocks,
GitHub tokens, AWS access keys or long literal credentials. Fixture test tokens
were identified as test data. The hostname and commit-email findings prompted
the history rewrite above, which compared historical file trees and scanned
reachable objects for the identified values, including common archives. Pattern scans are
incomplete: repository settings, cached or deleted refs, historical workflow
artifacts and unrecognized secrets still require review before publication. Any
confirmed exposed credential should be rotated, even if later removed from history.

On 2026-12-29, npm's advisory audit of the locked gateway production dependency
and the locked runtime build dependencies reported zero known advisories. That
check changes over time and does not scan the Docker base image or prove the
absence of vulnerabilities. A subsequent pattern scan of the candidate found
no recognized private keys, GitHub tokens, AWS access keys, or the identified
old hostname/email; one password-shaped match was a synthetic test fixture.

## Test scope

See the PR or release notes for the exact test run. The first GitHub CloudTAK
14.10 compatibility job failed because the host linter scanned the vendored
decoder and Node files did not declare `process`. The candidate now keeps the
vendored bytes in a text-named file and explicitly imports `process` in the
affected Node files; the subsequent GitHub run passed lint, type-check and build.
Every further change still requires a fresh CI run. Unit tests use simulated
services and a local WebSocket fixture; they do not establish production audio,
load behavior, iOS/Android permissions, or the correctness of every security
boundary. Independent review and a fresh installation remain necessary.
