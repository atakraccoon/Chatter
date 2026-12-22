# Chatter authentication gateway

The gateway turns a MeshRelay self-enrollment code into a browser device credential, then uses that credential for MeshRelay's MRS1 UDP voice session. Users sign in on MeshRelay's `/enroll` page through its configured OIDC provider (Authentik in the current deployment). MeshRelay itself matches the verified OIDC `sub` to its directory-synced account and creates a single-use enrollment code. Chatter never receives an Authentik password or treats an Authentik token as a MeshRelay credential.

The first sign-in needs the Chatter handoff patch from [`../meshrelay/README.md`](../meshrelay/README.md). After the user selects **Continue to Chatter**, a one-time MeshRelay code is handed to the same-origin gateway. The gateway verifies it against the pinned MeshRelay server, receives the account's new device key, and stores that key in a 30-day encrypted, `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The browser's JavaScript never receives or stores the device key. MeshRelay's normal account, channel, and floor permissions remain authoritative.

## Configuration

Copy `.env.example` to `.env` and set:

- `CHATTER_ALLOWED_ORIGIN`: exact HTTPS CloudTAK origin, without a path or trailing slash.
- `MESHRELAY_HOST` and `MESHRELAY_PORT`: MeshRelay host and MRS1 UDP port, normally `5000`.
- `MESHRELAY_ENROLL_URL`: the exact HTTPS MeshRelay `/enroll` URL.
- `MESHRELAY_SERVER_FINGERPRINT`: SHA-256 fingerprint of the MeshRelay X25519 public identity key, as 64 hex characters.
- `CHATTER_DEVICE_COOKIE_KEY`: 32 random bytes written as 64 hex characters. Generate with `openssl rand -hex 32`. Keep this value stable. Changing it signs out saved browser devices.

The gateway verifies the pinned MeshRelay identity before it accepts an enrollment credential. Never use the private MeshRelay identity key as this fingerprint.

## HTTP and WebSocket routes

All routes are same-origin behind the CloudTAK HTTPS proxy:

- `GET /chatter/config`: enrollment URL and whether this browser has an encrypted device cookie; returns no credential.
- `GET /chatter/enroll/complete`: isolated callback page that reads the one-time credential from the URL fragment, removes it from browser history, and sends it to the gateway over same-origin HTTPS.
- `POST /chatter/device/claim`: verifies the one-time code with MRS1 and saves the resulting MeshRelay device key in the encrypted cookie.
- `POST /chatter/device/logout`: expires that browser's cookie.
- `GET /chatter/ws` (WebSocket upgrade): reads the cookie and opens the regular MRS1 voice session.
- `GET /healthz`: process health only.

Proxy `/chatter/ws`, `/chatter/config`, `/chatter/device/claim`, `/chatter/device/logout`, `/chatter/enroll/complete`, and `/chatter/enroll-complete.js` to `127.0.0.1:8781`, preserving each path. Keep the published port loopback-only and do not expose 8781 to the internet.

## MeshRelay session

After a saved-device connection, the gateway verifies MRS1 over UDP, joins wire channel 0 (MeshRelay channel 1), sends a heartbeat every 10 seconds, displays agency channel names, supports switching only to listed channels, requests the talk floor, and relays audio. The plugin sends the callsign from CloudTAK Settings → Callsign & Device Preferences. MeshRelay validates ownership. If CloudTAK has no callsign value, the MeshRelay username is used.

The browser asks for microphone permission only after a user action. Outgoing PCM and incoming PCM/Opus use the existing audio path. Opus playback depends on WebCodecs support. The browser and operating system may suspend background audio or microphone capture, so Chatter releases PTT on tab hide or focus loss.

The gateway does not log enrollment codes, device keys, OIDC credentials, or request bodies. Its device cookie is encrypted with AES-256-GCM. Treat `.env` as a secret file and do not add it to Git.
