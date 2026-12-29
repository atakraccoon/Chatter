# Development and release gates

Run the development commands below from a full repository checkout. The
guided installation ZIP includes a source subset, not the whole test checkout.

## Runtime build

This development candidate can be built without fetching the runtime npm
dependencies using Node.js 24's experimental type stripping and internal parser:

```sh
npm --prefix runtime run build:offline
node runtime/verify-bundle.mjs
python3 scripts/package-runtime-guided.py
```

The result is under `runtime/dist/`. The offline builder uses unstable Node
internals, so pin and test the Node version. The official `@tak-ps/plugin`
builder has also produced a structurally valid archive using the runtime lock,
but its output has not been tested on the target devices. Do not publish
artifacts from a different builder without repeating compatibility and notice
checks. Never commit runtime artifacts or credentials to source history.

CI checks out the pinned upstream decoder and libopus commits, verifies the
vendored decoder against the former, and archives their source alongside the
candidate. Local development packages without those archives print a warning;
set `CHATTER_REQUIRE_DECODER_SOURCE=1` when packaging a release candidate to
make their absence an error. Both bundled WebAssembly modules were rebuilt
byte for byte from pinned upstream source; see
[codec provenance](docs/CODEC-PROVENANCE.md) for the tools and commands.

In a successful GitHub Actions run, the `chatter-runtime-candidate` artifact
contains the matching guided ZIP, plugin archive and checksums for testing.
CI artifacts expire and are not GitHub Release assets; verify the
commit and remaining release gates before distributing them.

## Automated checks

With the gateway's locked npm dependency installed and the runtime bundle built:

```sh
npm ci --prefix gateway --ignore-scripts
node scripts/check-runtime-license-inventory.mjs
node --test gateway/test/*.test.mjs tests/*.test.mjs
python3 scripts/package-runtime-guided.py
python3 -m unittest discover -s tests -p 'test_*.py' -v
node runtime/verify-bundle.mjs
```

Python installer tests require PyYAML. These tests include mocks and do not
replace a live InfraTAK, CloudTAK, MeshRelay and mobile-device test.
CI also runs `tests/test_docker_update.py` with
`CHATTER_RUN_DOCKER_INTEGRATION=1` on an isolated Docker project. This exercises
an update from the exact dev.8 gateway source, volume copying, an administrator
settings save against a synthetic CloudTAK profile, and rollback. It does not
replace a test with a live CloudTAK server or mobile devices.

The printable quick start is generated from the repository root with
`python3 scripts/build-quickstart-pdf.py`. Its build-tool versions and notices
are recorded in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Regenerate
it after version or content changes and visually review all pages.

When the runtime lock changes, regenerate its review inventory from the
repository root with `npm ci --prefix runtime --ignore-scripts`, followed by
`node scripts/inventory-runtime-licenses.mjs` and
`node scripts/inventory-optional-licenses.mjs`. The second script downloads
the exact locked optional npm packages without lifecycle scripts. Review the
result and unresolved entries before committing it; the inventory is not legal
certification and does not inventory CloudTAK or the container base image.

## Before a stable release

- Test a newcomer installation on a clean host and verify the matching plugin,
  gateway, Caddy consent, persistence, recovery and upgrade/rollback.
- Test two-way account and guest audio, channels, PTT, output selection,
  interruptions and privacy on web, stock Android and stock iOS. Record exact
  versions and publish only the combinations actually verified.
- Review the release assets for credentials and private metadata. Identified
  history was rewritten and the private backup artifact was removed; older
  commit objects may still be accessible by SHA, which the owner accepts.
- Recheck the provenance, source and notices of every dependency whenever the
  decoder, build method, or release artifacts change. The current bundled
  Opus and puff WebAssembly modules have byte-for-byte matching source builds.
- Confirm CloudTAK token-expiry/revocation behavior in a live deployment. The
  gateway checks the same token every minute, closing on an explicit 401/403 or
  identity change. During API outages it retries; stateless tokens may remain
  valid until expiry. Test active voice during logout and renewal.
- Run independent security review and resource/exhaustion testing. The
  gateway accepts unauthenticated WebSocket upgrades before the first message;
  its timeout and global connection cap do not replace proxy protections or
  per-client rate limits.
- Prepare tagged release assets, checksums, a private security reporting path,
  supported versions and release notes. Do not mark this development candidate
  as public-ready until its gates pass.

## Release layout references

The official [CloudTAK plugin sample](https://github.com/dfpc-coe/CloudTAK-Plugin-Sample)
uses an uploaded runtime `.tar.gz` and per-client plugin activation. The
[D4H personnel plugin](https://github.com/clptak/cloudtak-plugin-d4h-personnel/releases)
publishes a versioned plugin archive as a GitHub Release asset and documents
its separate server installation. Chatter follows the same simple download
pattern, while its separate gateway has its own guided installer. D4H's server
routes and rebuild instructions do not apply to Chatter.
