# Contributing to Chatter

Chatter is in public-beta preparation. Changes should keep the CloudTAK plugin,
gateway, and TAK Portal package compatible with the same Chatter revision.

## Before opening a pull request

1. Open an issue for a larger feature or behavior change so the scope can be discussed.
2. Create a branch from `main` and make a focused change.
3. Run the checks below and include the results in your pull request.
4. Remove personal hostnames and redact credentials from screenshots, logs, and examples.

Do not commit `.env` files, API tokens, passwords, guest-event invite URLs,
cookies, MeshRelay fingerprints, server private keys, or real user data. The
repository ignores common local secret files, but contributors still need to
check staged changes before committing.

## Local checks

From the repository root:

```sh
npm run test:gateway-origin
npm run test:marketplace
node --check gateway/server.mjs
bash -n scripts/install-cloudtak-gateway.sh
```

For the CloudTAK compatibility check, use CloudTAK `v14.10.0`, place this
repository under `app/plugins/Chatter`, and run `npm run lint`, `npm run check`,
and `npm run build` from `CloudTAK/app`.

## Review and release flow

- Pull requests target `main`; do not push feature work directly to `main`.
- Keep pull requests small enough to review and describe any gateway settings or
  data-volume migration effects.
- Releases should use an annotated version tag and a GitHub Release with the
  matching install ref. A beta release should use a clear prerelease label.
- Do not add a repository-wide `LICENSE` until the maintainer chooses the
  project license. Third-party licenses are listed in
  [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
