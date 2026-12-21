# Chatter authentication gateway

The gateway accepts one sign-in message over a WebSocket, verifies the exact request `Origin`, then performs MeshRelayServer v4.20's regular-client MRS1 password handshake over UDP 5000. It requires a configured server fingerprint and verifies both the MeshRelay server proof and the account proof. After sign-in it maintains the encrypted UDP session, joins agency channel 1 using the MeshRelay username as callsign, sends a heartbeat every 10 seconds, forwards agency channel names to the browser, and processes channel-join requests. It does not yet relay audio or control PTT.

The gateway uses only the agency, username, and password entered for the MeshRelay phone account. It does not query Authentik, TAK Portal, LDAP, CloudTAK login, or any directory-sync integration. Use a locally managed MeshRelay phone account with a password; a directory-managed account without a password will be rejected by MeshRelay.

## Configuration

Copy `.env.example` to `.env` and set:

- `CHATTER_ALLOWED_ORIGIN`: exact HTTPS origin where CloudTAK is served, with no path or trailing slash.
- `MESHRELAY_HOST`: the MeshRelayServer host.
- `MESHRELAY_PORT`: normally `5000`.
- `MESHRELAY_SERVER_FINGERPRINT`: SHA-256 fingerprint of the server's X25519 public identity key, as 64 hex characters. Use the fingerprint displayed by the trusted MeshRelay server dashboard. Do not put a password or the server's private identity key here.

The fingerprint is mandatory. The gateway does not trust an unverified first connection before sending a password proof.

## Run behind the existing HTTPS proxy

From this directory, create the local env file and fill the server-fingerprint value:

```sh
cp .env.example .env
nano .env
docker compose up -d --build
```

The container publishes only `127.0.0.1:8781` on the host. Add a WebSocket reverse-proxy rule for `/chatter/ws` on the CloudTAK HTTPS site to `127.0.0.1:8781`; keep the gateway port loopback-only. Do not expose port 8781 to the public internet. The route must preserve the `/chatter/ws` path and WebSocket upgrade headers. The project-specific VM steps are in [VM-DEPLOY.md](../VM-DEPLOY.md).

The gateway expects exactly one HTTPS `Origin`, configured by `CHATTER_ALLOWED_ORIGIN`. Browser traffic must reach it through the TLS reverse proxy. `/healthz` returns only basic readiness and reports `voiceAvailable: false`.

## Browser request

The CloudTAK plugin connects to same-origin `wss://<cloudtak-host>/chatter/ws` and sends one text JSON message:

```json
{"type":"login","agency":"agency-id","username":"phone-user","password":"one-time-password"}
```

The gateway does not log request bodies or credentials, does not persist them, and does not return a reusable credential or token. JavaScript strings cannot be reliably overwritten in memory; callers drop references immediately after the handshake.

## Current behavior

`authenticated` means MeshRelay accepted the regular phone-account password and the response proof checked against the MRS1 server identity and verifier. The gateway then keeps the MRS1 session open, joins wire channel 0 (the first agency channel), sends heartbeats, and returns the agency channel names. The panel can request another listed agency channel, and the gateway confirms it when MeshRelay returns the channel list after JOIN. Audio codecs, floor messages, and PTT remain to be implemented.
