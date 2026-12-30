# Developing Chatter

This guide is for contributors building from a full repository checkout. To
install a release, use the [installation guide](INSTALL.md). The guided ZIP
contains a source subset rather than the full test checkout.

## Build the runtime package

The offline runtime builder uses Node.js 24's experimental type stripping and
internal parser; use a tested Node.js 24 version and verify its output:

```sh
npm --prefix runtime run build:offline
node runtime/verify-bundle.mjs
python3 scripts/package-runtime-guided.py
```

Output is written to `runtime/dist/`. The official `@tak-ps/plugin` builder
can also produce a structurally valid archive, but its output has not been
validated on the target devices. Its licensing notes differ from the offline
bundle; see [third-party notices](THIRD-PARTY-NOTICES.md) before distributing
its output.

A complete release package includes pinned upstream decoder and libopus source
archives. CI checks out those sources and creates the archives before
packaging. Without them, the local packager warns that the output is for
development; `CHATTER_REQUIRE_DECODER_SOURCE=1` makes their absence an error.
See [codec provenance](docs/CODEC-PROVENANCE.md) for the source and binary
verification.

Successful GitHub Actions runs provide a `chatter-runtime-candidate` artifact
with the guided ZIP, plugin archive, and checksums. CI artifacts expire and are
separate from GitHub Release downloads.

## Run checks

Install the gateway's locked dependency, then run the tests from the repository
root after building the runtime bundle:

```sh
npm ci --prefix gateway --ignore-scripts
node scripts/check-runtime-license-inventory.mjs
node --test gateway/test/*.test.mjs tests/*.test.mjs
python3 scripts/package-runtime-guided.py
python3 -m unittest discover -s tests -p 'test_*.py' -v
node runtime/verify-bundle.mjs
```

The Python tests require PyYAML. CI also runs a Docker integration test for a
guided update and recovery. These checks use fixtures and simulated services;
they do not replace testing on a live server and the intended mobile devices.
See [security and compatibility notes](CODE_REVIEW.md) for current limits.

## Documentation and notices

Generate the printable quick start from the repository root with
`python3 scripts/build-quickstart-pdf.py`, then inspect the rendered pages.
Its build-tool licenses are in [third-party notices](THIRD-PARTY-NOTICES.md).

When the runtime dependency lock changes, install it with
`npm ci --prefix runtime --ignore-scripts`, then run
`node scripts/inventory-runtime-licenses.mjs` and
`node scripts/inventory-optional-licenses.mjs`. The optional inventory script
downloads the locked npm packages without running lifecycle scripts. Review
the resulting notices and any unresolved entries before distributing a build.

See [Contributing](CONTRIBUTING.md) for pull requests and
[Releasing](RELEASING.md) for the release package layout.
