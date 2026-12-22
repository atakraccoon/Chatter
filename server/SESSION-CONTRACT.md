# Chatter sign-in and transport contract

## Shared identity and admin configuration

The browser sends its CloudTAK bearer token to the same-origin gateway for `/chatter/config`, sign-in actions, and WebSocket connection setup. The gateway validates it with CloudTAK `/api/profile`, then uses the verified CloudTAK username as the browser-device binding. Admin settings are read and changed through `/chatter/admin/config`; every call revalidates the CloudTAK session and requires the profile's `system_admin` flag. The UI's visibility state is only presentation.

Admin settings persist in `/data/chatter-config.json`: MeshRelay host, UDP port, fingerprint, enrollment URL, allowed methods, and guest event definitions. Guest event invitation URLs are bearer links and are never returned by public `/chatter/config`; users receive only event IDs and labels. The cookie encryption key persists in `/data/device-cookie-key`. Both files live on the Compose `chatter_gateway_data` volume.

## Account sign-in paths

### MeshRelay username and password

1. The user submits MeshRelay agency, username, and password over the CloudTAK HTTPS origin to `/chatter/device/login`.
2. The gateway authenticates with the admin-configured, fingerprint-pinned MRS1 server. Request bodies and passwords are not logged or persisted.
3. If MeshRelay returns a device key, the gateway discards the authenticated session and stores the device key in a 30-day encrypted, `HttpOnly`, `Secure`, `SameSite=Strict` cookie. If no device key is returned, the active session is held in gateway memory for a short handoff and the user must sign in again after disconnect.
4. The browser opens `/chatter/ws` and sends the CloudTAK token, callsign, and one-time gateway session ID when needed. The gateway verifies the token and either consumes the short-lived session or authenticates the saved device cookie.

### Authentik through MeshRelay OIDC

1. Chatter asks the gateway to create a 10-minute enrollment attempt bound to the verified CloudTAK user, then opens MeshRelay `/enroll` in a popup.
2. MeshRelay redirects to its configured OIDC provider, matches the verified OIDC subject to its directory-synced account, and issues the one-time code. Chatter never collects Authentik credentials or treats an Authentik token as MeshRelay authorization.
3. The MeshRelay handoff places the single-use code in a URL fragment for the Chatter callback. The callback removes the fragment from browser history and sends the code over the attempt-specific `BroadcastChannel` to the original tab.
4. The gateway verifies the CloudTAK user and attempt cookie, performs MRS1 authentication against the pinned MeshRelay fingerprint, and stores the returned device key in the same per-user encrypted cookie format.

## Guest event path

1. The user selects an admin-configured event ID and enters a display name. No MeshRelay account password is required.
2. The gateway validates the CloudTAK session, resolves the event ID from its private config, and connects to `wss://<event-host>/ws/guest` with the event token.
3. The gateway proxies MeshRelay guest channel, floor, and Opus audio messages over the existing CloudTAK-origin WebSocket. It accepts only PTT and channel commands for that upstream session.
4. MeshRelay remains authoritative for the event's expiry, channel access, guest naming, and floor rules. Guest event links are bearer credentials and must be stored and backed up as secrets.

## Shared voice behavior

Regular account sessions use MRS1 over UDP; browsers cannot open raw UDP sockets. The gateway joins the requested channel, sends heartbeats, returns authorized agency channels, and applies only listed channel switches. The plugin reads `tak_callsign` from CloudTAK Settings and uses it for regular MeshRelay accounts. Guest sessions use the entered guest name.

Microphone access begins only after a user action. Regular MRS1 sessions use the existing PCM/Opus audio path. Guest sessions use MeshRelay's 16 kHz Opus WebCodecs wire format. Chatter releases PTT on tab hide or focus loss. Browser and operating-system rules can suspend hidden-page audio; reliable lock-screen PTT needs a native/platform integration.

## Failure handling and trust boundaries

- Password and guest methods are disabled unless the CloudTAK admin enables them and required config is valid.
- Saved account cookies include the configured MeshRelay host, port, and server fingerprint. Changing any of these values invalidates the device binding and requires another sign-in.
- A revoked device, changed server, or expired session requires an account sign-in again.
- Guest event refusals or expiry messages come from MeshRelay and are shown in Chatter.
- A temporary network failure closes the session. PTT is released and microphone capture is stopped on disconnect.
- The gateway checks the request origin on state-changing HTTP routes and browser WebSocket upgrades. It does not log request bodies, bearer tokens, passwords, enrollment codes, device keys, or guest tokens.
