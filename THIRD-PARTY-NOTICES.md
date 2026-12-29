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
| `puff` | WASM decompression code; pinned upstream altered source is included; correspondence with the embedded binary still needs verification | zlib-style terms; [licenses/puff-upstream.h](licenses/puff-upstream.h) and [runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md) |
| `@eshaz/web-worker` | 1.2.2 dependency in the upstream decoder lockfile; the offline builder supplies the browser's `Worker` instead of copying the Node worker implementation | Apache-2.0; [licenses/web-worker-Apache-2.0.txt](licenses/web-worker-Apache-2.0.txt) |
| `ws` | 8.23.1; gateway Docker build installs the locked package | MIT; [licenses/ws-MIT.txt](licenses/ws-MIT.txt) |
| CloudTAK Plugin Sample | Sample / plugin API reference | MIT; [licenses/cloudtak-sample-MIT.txt](licenses/cloudtak-sample-MIT.txt) |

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
Do not treat the URL alone as a completed corresponding-source review: before a
public release, verify and make available the exact upstream codec, puff,
toolchain inputs, and build instructions for the distributed decoder.

## Host software and build tools

CloudTAK provides Vue and its plugin API at runtime. The plugin is designed for
CloudTAK, which has its own AGPL-3.0 license. MeshRelayServer is a separate
AGPL-licensed service. Neither project is bundled as a complete application in
the guided ZIP. InfraTAK, TAK Portal, Caddy, Docker, Node.js and its Alpine base
image are separate projects used by some installations; consult their own
notices when redistributing them. A Docker build downloads its base image and
`ws`; image-level dependencies and optional native packages require their own
inventory if an image is distributed.

The developer manifests also name Vue (MIT), `@capacitor/preferences` (MIT),
TypeScript (Apache-2.0), `vue-tsc` (MIT), `@tak-ps/plugin` (ISC metadata),
`@tak-ps/vue-tabler`, MapLibre GL JS (BSD-3-Clause) and Vue Router (MIT).
Upstream license copies for the identifiable dependencies are in `licenses/`;
verify them against the exact package versions selected for a release. These are build or host
dependencies, not all copied into the offline runtime bundle. The `runtime`
manifest has no complete local lockfile and the official build has not been
reproduced in this environment. Verify the full resolved dependency tree,
licenses, notices, provenance and compatibility for the **actual release
build** before publishing; this inventory is not a certification that every
transitive package is accounted for.

**Unresolved license metadata:** At the time of this review,
`@tak-ps/vue-tabler` upstream package metadata reports ISC while its repository
`LICENSE` says MIT. The repository MIT text is included as found, not as a
resolution of the conflict. Verify the exact resolved package and clarify its
terms with the upstream maintainer before publishing a build that includes it.
The current `@tak-ps/plugin` npm metadata says ISC, but its referenced source
repository could not be verified in this review. Verify that package's shipped
license and notices too.
