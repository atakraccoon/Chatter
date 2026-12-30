# TAK Portal Marketplace integration

Chatter is not currently available through the TAK Portal CloudTAK
Marketplace. The files in this directory are a **draft integration**, not an
installation method for the current beta. To install Chatter, follow the
[guided installation](../../INSTALL.md).

For a future Marketplace integration, the runtime plugin and gateway need to
come from the same selected release. The installation must preserve gateway
data, handle update and recovery, and stop rather than fall back to rebuilding
CloudTAK or modifying MeshRelayServer. Any proxy change must be shown to the
administrator for approval. The draft catalog entry must remain disabled
until the integration supports and verifies those behaviors.

See [Development](../../DEVELOPMENT.md) for the current build and test path.
