# Packaging a Chatter release

This guide is for contributors preparing release downloads. A release should
identify the tested CloudTAK, MeshRelayServer, browser, and mobile app versions,
as well as any compatibility or security testing still underway. Current beta
limitations are described in [security and compatibility notes](CODE_REVIEW.md).

## Version numbers

Chatter uses Semantic Versioning: `MAJOR.MINOR.PATCH`. The GitHub tag adds a
`v` (for example, `v0.4.0-beta.1`); the version inside files and packages
does not.

- During the beta, use a prerelease suffix, such as `0.4.0-beta.1`, then
  `0.4.0-beta.2` for the next build in that release cycle. Start a new minor
  version, such as `0.5.0-beta.1`, when beginning a meaningful new feature
  cycle. While the major version is zero, compatibility can still change.
- If preparing the first stable release, use release candidates such as
  `1.0.0-rc.1` when appropriate. Publish `1.0.0` without a prerelease suffix
  only when the maintainers decide it is ready for general use.
- After stable `1.0.0`, use patch versions for compatible fixes, minor versions
  for backward-compatible features, and major versions for breaking changes.
  New prereleases can use suffixes such as `1.1.0-beta.1` or `2.0.0-rc.1`.

The next feature cycle can start at `0.4.0-beta.1`; a fix to the existing
cycle can instead be `0.3.0-beta.4`. These are conventions, not a promise to
release a particular version. Keep the plugin, gateway installer, lockfile,
download names, documentation, and release tag in sync. Mark beta and release
candidate downloads as prereleases on GitHub. Before a stable release, remove
beta-only labels where appropriate and review the publication workflow; the
current automated publishing job is specifically limited to beta.3.

Existing published tags and downloads retain their original version numbers.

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
