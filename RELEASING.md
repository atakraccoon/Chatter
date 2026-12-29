# Preparing a GitHub beta release

The initial public beta is intentionally available while the clean-server,
update, and real mobile audio tests in [CODE_REVIEW.md](CODE_REVIEW.md) are
still underway. State that limitation in the release notes; do not present the
beta as a verified stable release. The branch histories were rewritten to
remove identified private details. The owner downloaded the private history
backup, and the artifact and identified old workflow runs were removed. Older
commit objects may remain accessible by SHA or through caches; the owner accepts
that residual exposure. Review the assets and account settings before changing
visibility and do not restore the old history.

## Build and verify the exact candidate

1. Start from the reviewed commit, with a clean checkout. Use a fresh, isolated
   build directory and the documented Node.js version.
2. Verify corresponding source and third-party notices for the exact artifacts.
   The current bundled WebAssembly modules have matching source rebuilds;
   repeat that verification when their inputs change.
3. Run the commands in [DEVELOPMENT.md](DEVELOPMENT.md). Test the official
   plugin builder as well as the development offline builder before choosing
   which to publish. Do not substitute a different builder without retesting
   its output and legal notices.
4. Record the current clean-install, update, rollback, and two-way audio test
   results on web and the intended stock mobile devices against unmodified
   MeshRelay. Clearly identify any testing that is still underway.
5. Scan the exact source tree, build output, generated archives, Git tags and
   all accessible history for secrets and private data. Never put production
   tokens or guest invitation links in release notes.
6. Run all CI checks and disclose whether an independent security review has
   been completed. Verify that the generated ZIP contains the same runtime
   version as the separate plugin archive.

The development packager writes the following to `runtime/dist/`:

- `chatter-guided-VERSION.zip`
- `chatter-mobile-VERSION.tar.gz`
- `Chatter-Quick-Start.pdf`
- `opus-decoder-0.7.12-upstream-source.tar.gz`
- `libopus-ddbe483-upstream-source.tar.gz`
- `SHA256SUMS`

Verify checksums with `cd runtime/dist && sha256sum -c SHA256SUMS`. A checksum
only confirms consistency with the published checksum file; it is not an
independent signature or guarantee that a package is safe.

## Prepare and publish a release in GitHub

A private development draft may be prepared before the gates pass so the owner
can test its downloads. Label it clearly as a draft for controlled testing.
The existing private dev.8 draft was built from commit `21e6bea1aeb5`; later
documentation commits do not change its existing archives. Do not replace a
tested file with different bytes under the same version; give the next
candidate a new version and build all matching assets from its reviewed commit.

Review the checks and disclose outstanding beta limitations before publishing.
To prepare the next draft:

1. On the repository's GitHub page, select **Releases → Draft a new release**.
2. Choose or create the version tag for the exact reviewed commit. Confirm the
   commit before creating the tag. A tag should not be moved after publication.
3. Give the release a clear beta title and summarize features, supported
   CloudTAK and MeshRelay versions, mobile test results and known limitations.
4. Attach the guided ZIP, the matching plugin `.tar.gz`, the printable quick
   start, both upstream codec source archives, and `SHA256SUMS`. Explain that
   the codec sources and quick start are also inside the guided ZIP, including
   for people downloading only the plugin.
   GitHub also offers source archives for the tag; verify all required
   corresponding source is actually available.
5. Select **Set as a pre-release**. Save the draft and review every link and
   attachment. Publishing the draft and making a private repository public are
   separate actions that the repository owner controls.

The official CloudTAK sample documents the runtime `.tar.gz` upload format, and
other plugin releases use versioned `.tar.gz` assets. Chatter also needs the
gateway, so the guided ZIP is the first-time installation download; the
standalone plugin is for an already compatible gateway. A GitHub release does
not itself make a TAK Portal Marketplace listing.
