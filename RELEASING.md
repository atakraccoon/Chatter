# Packaging a Chatter release

This guide is for contributors preparing release downloads. A release should
identify the tested CloudTAK, MeshRelayServer, browser, and mobile app versions,
as well as any compatibility or security testing still underway. Current beta
limitations are described in [security and compatibility notes](CODE_REVIEW.md).

## Version numbers

Chatter uses Semantic Versioning: `MAJOR.MINOR.PATCH`. The GitHub tag adds a
`v` (for example, `v0.5.0`); the version inside files and packages
does not.

- Use a patch increment for a backward-compatible bug fix: for example,
  `0.5.0` → `0.5.1`. Bug-fix releases do not use prerelease suffixes.
- Use a minor increment for new features, such as `0.5.1` → `0.6.0`.
  Feature previews may use an optional suffix such as `0.6.0-beta.1`.
- While the major version is zero, SemVer treats the public interface as
  unstable. Chatter still aims to make patch releases backward-compatible;
  describe any incompatible changes and upgrade steps clearly.
- `1.0.0` is reserved for when maintainers consider the public interface
  stable. After that, use major versions for incompatible public changes.

Keep the plugin, gateway installer, lockfile, download names, documentation,
and release tag in sync. GitHub's prerelease checkbox is separate from the
version string: selecting it does not add a suffix, and version-aware tools
still interpret `0.5.0` as a normal SemVer release. If marking the GitHub
release as a prerelease, link to its tag or the releases list rather than
assuming GitHub's latest-release endpoint will select it.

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
and explain the verified platforms and known limitations. If appropriate,
mark the GitHub release as a prerelease without changing the version string.
Preserve published tags and assets: if a file needs different
bytes, create a new version and matching checksums instead of replacing it.
A GitHub release does not automatically create a TAK Portal Marketplace listing.
