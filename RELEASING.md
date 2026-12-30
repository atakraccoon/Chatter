# Packaging a Chatter release

This guide is for contributors preparing release downloads. A release should
identify the tested CloudTAK, MeshRelayServer, browser, and mobile app versions,
as well as any compatibility or security testing still underway. Current beta
limitations are described in [security and compatibility notes](CODE_REVIEW.md).

## Build and check the assets

1. Start from a clean checkout of the commit being released. Use the build
   commands in [Development](DEVELOPMENT.md) and a tested Node.js version.
2. Include the pinned upstream decoder and libopus source archives, and check
   the corresponding source and third-party notices for the exact build.
3. Run the applicable automated checks. Record the results of clean install,
   update, recovery, and two-way audio tests, including any that are incomplete.
4. Check the source and release files for credentials and private data. Confirm
   the guided ZIP contains the matching plugin, gateway source, and guides.
5. Verify the checksums in the output directory:

   ```sh
   cd runtime/dist
   sha256sum -c SHA256SUMS
   ```

A checksum detects a mismatch with the checksum file; it is not an independent
signature or guarantee that a package is safe.

## Release downloads

A release includes:

- `chatter-guided-VERSION.zip` — guided gateway installer and matching plugin.
- `chatter-mobile-VERSION.tar.gz` — plugin for a matching gateway.
- `Chatter-Quick-Start.pdf` and `SHA256SUMS`.
- The pinned upstream `opus-decoder` and `libopus` source archives, also
  included in the guided ZIP.

Create a GitHub release and tag for the reviewed commit, attach those files,
and explain the verified platforms and known limitations. Mark beta releases
as pre-releases. Preserve published tags and assets: if a file needs different
bytes, create a new version and matching checksums instead of replacing it.
A GitHub release does not automatically create a TAK Portal Marketplace listing.
