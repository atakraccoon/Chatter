# Third-party notices

The license for Chatter itself has not been selected. This file records current
direct dependencies and integrations; it does not grant a license to Chatter.
The list is not a complete inventory of transitive dependencies shipped by
CloudTAK or other upstream packages. Recheck notices against the resolved
lockfiles before publishing release artifacts.

## Direct dependencies

| Component | Chatter use | License | Source |
| --- | --- | --- | --- |
| `ws` 8.23.1 | Gateway WebSocket server | MIT | [package source](https://github.com/websockets/ws) |
| `@capacitor/preferences` | CloudTAK token storage API used by the plugin | MIT | [package source](https://github.com/ionic-team/capacitor-plugins/tree/main/preferences) |
| `@tak-ps/cloudtak` | Development-time CloudTAK plugin API types | AGPL-3.0-only | [CloudTAK](https://github.com/dfpc-coe/CloudTAK) |
| `Vue` | Development-time plugin component framework | MIT | [Vue](https://github.com/vuejs/core) |
| `TypeScript` | Development-time compiler | Apache-2.0 | [TypeScript](https://github.com/microsoft/TypeScript) |
| `vue-tsc` | Development-time Vue type checker | MIT | [vue-tsc](https://github.com/vuejs/language-tools) |

## Integrated projects

- [CloudTAK](https://github.com/dfpc-coe/CloudTAK) is the host application and
  is licensed AGPL-3.0-only. Chatter's CloudTAK build integration uses its
  plugin API; CloudTAK itself is not copied into this repository.
- [MeshRelayServer](https://github.com/RyanR3/MeshRelayServer) is the voice
  service. Its upstream repository is licensed AGPL-3.0. Chatter includes a
  patch helper for MeshRelayServer v4.20 enrollment and does not include the
  MeshRelayServer binary or full server source.
- [TAK Portal](https://github.com/ValleyTacticalSolutions/TAK-Portal) is the
  intended Marketplace host and is licensed AGPL-3.0. Chatter contains a package
  definition for a future catalog submission; it does not include TAK Portal
  source code.

This inventory is an attribution starting point, not a legal determination of
which license should apply to Chatter. Recheck direct and transitive dependency
notices when preparing a release artifact.
