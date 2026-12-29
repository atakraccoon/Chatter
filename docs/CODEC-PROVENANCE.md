# Opus WebAssembly provenance

Chatter's offline runtime bundle incorporates the `opus-decoder` 0.7.12
distribution from `wasm-audio-decoders`. Its vendored JavaScript matches
`src/opus-decoder/dist/opus-decoder.min.js` at upstream commit
[`5db1ecd6c3725e568f5b669355f766fe82410c2d`](https://github.com/eshaz/wasm-audio-decoders/tree/5db1ecd6c3725e568f5b669355f766fe82410c2d)
apart from a trailing newline. The offline builder removes the source-map
reference and wraps the bundle. That JavaScript contains two encoded
WebAssembly modules:

| Module | Uncompressed bytes | SHA-256 |
| --- | ---: | --- |
| Opus decoder | 93,685 | `8b67eda2a46e478f65c24c467dae9eac26293efae6484bfe762b9d1086058b4b` |
| puff decompressor | 2,665 | `e55e803264dc0f2eb2823141893387f14097dc1f11dc771066aa57abc1271d1f` |

Both modules have been rebuilt **byte for byte** from upstream source:

- The Opus module matched when built from the upstream source at
  [`c5a0c8f9f7e8f8323a21b6331638c4460e81daea`](https://github.com/eshaz/wasm-audio-decoders/tree/c5a0c8f9f7e8f8323a21b6331638c4460e81daea),
  with its libopus submodule at
  [`ddbe48383984d56acd9e1ab6a090c54ca6b735a6`](https://github.com/xiph/opus/tree/ddbe48383984d56acd9e1ab6a090c54ca6b735a6)
  and Emscripten 4.0.7, using the upstream Makefile targets.
- The puff module matched with the upstream `puff.c`, Ubuntu clang
  18.1.3 (1ubuntu1), and Binaryen `wasm-opt` 108, using the upstream
  Makefile's flags. The current encoded puff first appears in upstream commit
  [`c7603a8a2bca8491a9689014fe067064506ad968`](https://github.com/eshaz/wasm-audio-decoders/commit/c7603a8a2bca8491a9689014fe067064506ad968);
  its `puff.c` and `puff.h` bytes match the later source snapshot.

This establishes that the documented source and toolchains can produce the
same bytes. It does not establish which machine or toolchain the upstream
author actually used. The original source and libopus snapshots are included
with Chatter's guided package; their licenses are described in
[third-party notices](../THIRD-PARTY-NOTICES.md).

## Reproduce the comparison

Run from a full Chatter checkout on a disposable Ubuntu 24.04 build host with
Node.js 24, Git, make, autoconf, automake, libtool, clang-18, lld-18 and
Binaryen installed. These commands download source and a compiler SDK and can
take several minutes. Use the expected compiler versions above; a different
version can produce different bytes from the same source.

```sh
npm ci --prefix runtime --ignore-scripts
CH_REPO="$PWD"
CH_CODEC_DIR="$(mktemp -d)"
git clone https://github.com/eshaz/wasm-audio-decoders.git "$CH_CODEC_DIR/decoder"
git -C "$CH_CODEC_DIR/decoder" checkout c5a0c8f9f7e8f8323a21b6331638c4460e81daea
git -C "$CH_CODEC_DIR/decoder" submodule update --init modules/opus
git clone https://github.com/emscripten-core/emsdk.git "$CH_CODEC_DIR/emsdk"
git -C "$CH_CODEC_DIR/emsdk" checkout c69d433d8509c5c64564c2f0d054bf102a5cf67e
"$CH_CODEC_DIR/emsdk/emsdk" install 4.0.7
"$CH_CODEC_DIR/emsdk/emsdk" activate 4.0.7
source "$CH_CODEC_DIR/emsdk/emsdk_env.sh"
cd "$CH_CODEC_DIR/decoder"
make libopus-configure
make src/opus-decoder/src/EmscriptenWasm.tmp.js
/usr/bin/clang-18 --target=wasm32 -nostdlib -flto -Wl,--export=puff \
  -Wl,--export=__heap_base -Wl,--no-entry -Wl,--lto-O3 \
  -Wl,--initial-memory=6291456 -Oz -DSLOW=1 \
  -o "$CH_CODEC_DIR/puff.wasm" src/common/src/puff/puff.c
/usr/bin/wasm-opt -lmu -O3 --reorder-functions --reorder-locals \
  --strip-producers --vacuum --converge "$CH_CODEC_DIR/puff.wasm" \
  -o "$CH_CODEC_DIR/puff.wasm"
node "$CH_REPO/scripts/verify-codec-wasm.mjs" \
  "$CH_CODEC_DIR/decoder/src/opus-decoder/src/EmscriptenWasm.tmp.js" \
  "$CH_CODEC_DIR/puff.wasm"
```

The verifier checks the bundled hashes and compares both rebuilt binaries.
It may also be run without arguments to check the bundled hashes only.
