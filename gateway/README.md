# Chatter gateway

The gateway is the server-side component of Chatter. It checks CloudTAK
sessions, stores Chatter administrator settings, and connects to MeshRelay on
behalf of signed-in users. Install it using the guided package in the
[installation guide](../INSTALL.md); configure it through the
[administrator guide](../ADMIN-GUIDE.md).

## Network and storage

For the documented InfraTAK installation, the gateway joins a CloudTAK Docker
network and listens on the host at `127.0.0.1:8782`. Caddy forwards the
CloudTAK site's `/chatter` paths, including WebSocket traffic, to the gateway.
The gateway needs access to CloudTAK's API, outbound UDP to the configured
MeshRelay host and voice port for account sign-in, and HTTPS/WSS access to the
host in a guest-event invitation. The MeshRelay hostname must be reachable
from the container: `127.0.0.1` inside it is the container itself.

The gateway's Docker volume holds its configuration, guest invitation links,
and a private key used to protect saved device credentials. Keep the volume
and secure its backups when updating. Local health checks show that the
gateway is responding; they do not prove MeshRelay sign-in or audio works.

## Security and troubleshooting

The gateway verifies CloudTAK sessions and checks system-administrator access
before allowing changes to its settings. It periodically rechecks a voice
session; a temporary CloudTAK API failure is retried, and a stateless token
may remain valid until it expires. Organization sign-in is hidden in this
beta, but its backend routes and settings are retained. See the
[session contract](../server/SESSION-CONTRACT.md) for details.

For route, sign-in, and audio problems, see
[Troubleshooting](../TROUBLESHOOTING.md). Do not include passwords, tokens,
device credentials, guest links, or unredacted logs in a public report.
