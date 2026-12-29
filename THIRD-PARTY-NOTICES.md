# Third-party notices and release inventory

Chatter's own original code is Copyright © 2026 Camden Bell (ATAK Raccoon)
and is licensed under AGPL-3.0-only. Third-party code remains under its own
license. Preserve the notices below when distributing the relevant artifacts.

## Included or used to build the runtime candidate

| Component | Version / use | License and notice |
| --- | --- | --- |
| Opus decoder and `@wasm-audio-decoders/common` | `opus-decoder` 0.7.12, common 9.0.7; the offline build includes the upstream prebuilt decoder | MIT; [runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md) |
| `simple-yenc` | 1.0.4 in upstream decoder lockfile; decoder dependency | MIT; [licenses/simple-yenc-MIT.txt](licenses/simple-yenc-MIT.txt) |
| libopus | Embedded in the upstream decoder | BSD-3-Clause; full notice in [runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md) |
| `puff` | WASM decompression code; altered upstream source is included and was rebuilt to identical bytes | zlib-style terms; [licenses/puff-upstream.h](licenses/puff-upstream.h) and [runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md) |
| `@eshaz/web-worker` | 1.2.2 dependency in the upstream decoder lockfile; the offline builder supplies the browser's `Worker` instead of copying the Node worker implementation | Apache-2.0; [licenses/web-worker-Apache-2.0.txt](licenses/web-worker-Apache-2.0.txt) |
| `ws` | 8.23.1; gateway Docker build installs the locked package | MIT; [licenses/ws-MIT.txt](licenses/ws-MIT.txt) |
| CloudTAK Plugin Sample | Sample / plugin API reference | MIT; [licenses/cloudtak-sample-MIT.txt](licenses/cloudtak-sample-MIT.txt) |
| ReportLab | 4.4.10; used to generate the printable quick-start PDF | BSD-3-Clause; [license](licenses/documentation-tools/reportlab-4.4.10-LICENSE.txt) |
| Pillow and charset-normalizer | 13.0.0 and 3.5.3; installed requirements of the PDF generator | MIT-CMU and MIT; [Pillow](licenses/documentation-tools/pillow-13.0.0-LICENSE.txt) · [charset-normalizer](licenses/documentation-tools/charset-normalizer-3.5.3-LICENSE.txt) |

The PDF generator and its Python dependencies are build tools, not bundled
Python packages. The printable PDF uses the standard PDF Helvetica and Courier
fonts without embedding their font files.

The pinned upstream decoder dependency lockfile is preserved as
[licenses/opus-decoder-upstream-package-lock.json](licenses/opus-decoder-upstream-package-lock.json).
The altered puff source, header, README and build script from that commit are
in [runtime/vendor-src/puff](runtime/vendor-src/puff/). Upstream identifies the
copy as altered. The vendored decoder and puff build script have `.txt` added
to their original filenames so CloudTAK's linter does not parse them as project
source; their contents are unchanged. Restore the build script's original
filename when reproducing its upstream build. At the same commit, its libopus submodule points to
[`ddbe48383984d56acd9e1ab6a090c54ca6b735a6`](https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6).
The vendor file matches the upstream 0.7.12 prebuilt decoder at commit
`5db1ecd6c3725e568f5b669355f766fe82410c2d` apart from an added final newline.
Its Git blob SHA-1 before that newline is `7d77dcf21aa8378cbaf06c9faa27b8775e0dd836`.
The offline builder removes its source-map reference, wraps it, and includes
its notices in the generated JavaScript.

Upstream source: <https://github.com/eshaz/wasm-audio-decoders/tree/5db1ecd6c3725e568f5b669355f766fe82410c2d/src/opus-decoder>.
CI builds separate archives of the pinned upstream decoder source and its
libopus submodule and includes both in the guided ZIP. The packaging script
checks the upstream commits, submodule pointer and vendored decoder bytes.
Both bundled WebAssembly modules were rebuilt byte for byte from upstream
source. The Opus decoder matched using Emscripten 4.0.7; the puff module
matched with Ubuntu clang 18.1.3 and Binaryen 108. The exact source commits,
hashes, build flags, and reproduction steps are in
[docs/CODEC-PROVENANCE.md](docs/CODEC-PROVENANCE.md). The matching builds do
not establish which toolchain the upstream author originally used.

## Host software and build tools

CloudTAK provides Vue and its plugin API at runtime. The plugin is designed for
CloudTAK, which has its own AGPL-3.0 license. MeshRelayServer is a separate
AGPL-licensed service. Neither project is bundled as a complete application in
the guided ZIP. InfraTAK, TAK Portal, Caddy, Docker, Node.js and its Alpine base
image are separate projects used by some installations; consult their own
notices when redistributing them. A Docker build downloads its base image and
`ws`; image-level dependencies and optional native packages require their own
inventory if an image is distributed.

The pinned gateway base image declares Node 24.24.0 on both `linux/amd64` and
`linux/arm64`. Its [Alpine package inventory](licenses/container-base/alpine-packages.json)
lists 19 installed packages per platform and their declared license expressions.
The gateway Dockerfile pins `busybox`, `busybox-binsh`, and `ssl_client` to
`1.38.0-r13` after the base image is pulled; those runtime overrides are also
recorded in the inventory. The inspected final images' package versions,
declared licenses, upstream homepages, and pinned Alpine source-recipe links
are in [runtime package metadata](licenses/container-base/runtime-package-metadata.json).
npm and Yarn are removed from the running image after the locked production
dependency is installed.
[Node's license and dependency notices](licenses/container-base/node-LICENSE.txt)
match the Node 24.24.0 upstream license and the amd64 image's license file;
the same path was absent in the inspected arm64 image. The two inspected images
supplied identical [npm notices](licenses/container-base/npm-LICENSE.txt).
Standard SPDX license texts for the declared Alpine licenses are provided in
`licenses/container-base/standard-license-texts/`. These standard texts are not
a substitute for each package's specific copyright notices or corresponding
source. Review those requirements and any additional image contents before
distributing a built gateway image.

The developer manifests also name Vue (MIT), `@capacitor/preferences` (MIT),
TypeScript (Apache-2.0), `vue-tsc` (MIT), `@tak-ps/plugin` (ISC metadata),
`@tak-ps/vue-tabler`, MapLibre GL JS (BSD-3-Clause) and Vue Router (MIT).
These are build or host dependencies; not all are copied into the offline
runtime bundle. The runtime's resolved npm build dependencies are pinned in
[runtime/package-lock.json](runtime/package-lock.json). The machine-readable
[license inventory](licenses/build-inventory/index.json) records all 154 locked
packages, including 27 optional platform packages fetched for inspection, and
points to the original license files collected in the same directory. The
inventory checker validates the package versions and notice checksums.

The exact `opus-decoder` 0.7.12 and `@wasm-audio-decoders/common` 9.0.7 npm
packages declare MIT but did not contain separate license files. The
maintainer reviewed their upstream licensing and accepted those MIT terms for
this release. The vendored bundle's author and copyright notice, and the MIT
terms, are included in [runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md).
The inventory retains the factual record that the npm tarballs lacked separate
license files.

The optional `@tak-ps/plugin` 0.1.0 developer tool declares ISC but did not
include a separate license file. It is not incorporated into the distributed
offline-built runtime bundle; its notice provenance remains to be reviewed
before distributing that tool or relying on another builder's output. The
official builder has produced a structurally valid archive with this lockfile,
but the release uses the offline builder.

This inventory covers the runtime npm lock, not every dependency of the host
CloudTAK build or the Node/Alpine container image. Review the exact release
artifacts and image before claiming complete third-party coverage.

**Unresolved license metadata:** `@tak-ps/vue-tabler` is present in the runtime
lock as a peer of the optional official builder, but is not copied into the
offline runtime bundle. Its npm metadata reports ISC while its packaged and
repository `LICENSE` says MIT. The MIT text is included as found, not as a
resolution. Clarify the terms before distributing a build that includes it.
