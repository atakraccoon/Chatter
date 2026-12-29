# Contributing to Chatter

Chatter is an experimental runtime plugin and gateway. Start with the
[development guide](DEVELOPMENT.md) for build commands, tests, and outstanding
release checks. The [session contract](server/SESSION-CONTRACT.md) describes
the current sign-in and voice boundaries.

## Making a change

1. Discuss larger features or behavior changes in an issue first.
2. Create a focused branch and explain the problem and proposed behavior in
   the pull request. Include the checks and devices you tested.
3. Preserve the runtime installation: it should not require rebuilding
   CloudTAK or modifying MeshRelayServer. TAK Portal marketplace support is a
   future goal, not the current installation method.
4. Keep organization sign-in hidden in the UI during this beta; preserve the
   backend and existing saved settings unless a change is explicitly agreed.
5. Describe changes to gateway configuration, its data volume, and upgrade or
   rollback behavior. Follow the testing and release gates in
   [DEVELOPMENT.md](DEVELOPMENT.md) and [RELEASING.md](RELEASING.md).

## Security and licensing

Never commit credentials, private keys, `.env` files, cookies, CloudTAK tokens,
guest invite URLs, real user data, or personal server addresses. Review staged
changes, logs, and screenshots before sharing them. Use
[SECURITY.md](SECURITY.md) for sensitive security reports.

Contributions to Chatter's original code are under
[AGPL-3.0-only](LICENSE). Preserve applicable third-party license texts and
notices, and identify new or changed dependencies in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). A package metadata license
field alone does not settle every notice or source-distribution question.
