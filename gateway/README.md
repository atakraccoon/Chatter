> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](../INSTALL.md).

# Chatter gateway

The gateway sits beside CloudTAK and connects it to a MeshRelay server. The MeshRelay host can be elsewhere. The plugin sends browser traffic to the gateway through same-origin HTTPS/WSS; the gateway uses outbound UDP for regular MeshRelay accounts and outbound WSS for guest events.

## Admin setup

For a CloudTAK VM build, run [`../scripts/install-cloudtak-gateway.sh`](../scripts/install-cloudtak-gateway.sh) after rebuilding and starting the API container. It copies the gateway source and audio worklet from the built API image, so the sidecar uses the exact Chatter revision installed through `WEB_PLUGINS`. It does not edit CloudTAK Compose files or Caddy by default. The optional systemd Caddy flow requires explicit flags and an interactive confirmation after showing the proposed route.

The `/chatter` route is a host deployment concern. The CloudTAK administrator panel configures MeshRelay and sign-in behavior after the gateway is reachable; it cannot safely mutate the VM's Caddy service from the browser. The installer provides the smallest supported host-side step and leaves non-standard Caddy deployments for their existing owner-approved configuration path.

For standalone deployment, create `gateway/.env` from `.env.example`. You can pin `CHATTER_ALLOWED_ORIGIN` to the exact CloudTAK HTTPS origin; if unset, the gateway requires the exact HTTPS origin derived from Caddy's forwarded scheme and original `Host` header. Set `CLOUDTAK_API_ORIGIN` to the CloudTAK origin or, when the gateway shares CloudTAK's private Docker network, to `http://api:5000`. The MeshRelay settings can be left blank at first. On first start the gateway creates a private cookie-encryption key in its persistent Docker volume; keep that volume during upgrades and backups.

TAK Portal Marketplace mode supplies `CLOUDTAK_API_ORIGIN=http://api:5000` and uses the forwarded HTTPS host to check the browser origin. It does not need a per-install `.env` file. The package's Compose overlay is in `../marketplace/tak-portal/compose.plugin-chatter.yml`.

After the plugin is included in the CloudTAK API build, sign in to CloudTAK with a system administrator account, open **Chatter → Administrator → Chatter sign-in setup**, and enter:

- MeshRelay host reachable by the gateway, UDP port, and the 64-character SHA-256 server fingerprint.
- MeshRelay `/enroll` URL if Authentik organization sign-in is enabled.
- The sign-in options to allow: MeshRelay account, Authentik, and/or guest events.
- For each guest event, a display name and the complete HTTPS invitation URL from its MeshRelay QR code.
- The callsign source: each user's CloudTAK callsign or a user-entered value. In user-entered mode, set the label shown in the sign-in form.

The gateway verifies `system_admin` through CloudTAK's `/api/profile` endpoint for every admin read or save. Hiding the settings panel in the UI is not the security boundary. Settings are saved in `/data/chatter-config.json`; guest invitation URLs are bearer links, so the file stays inside the gateway volume with private file permissions.

An operator can choose from the enabled methods:

1. **MeshRelay account:** agency, username, and password are sent over the CloudTAK HTTPS origin to the gateway. The gateway authenticates with MRS1, drops the password, and saves a returned device key in an encrypted, account-bound browser cookie. Eight failed attempts per CloudTAK user are allowed in a ten-minute window before a temporary cooldown. If MeshRelay does not return a device key, the authenticated session is kept in gateway memory for one short handoff and the user will need to sign in again after a disconnect.
2. **Authentik:** the user is redirected to MeshRelay's OIDC-backed `/enroll` page. Chatter does not collect Authentik credentials. The one-time MeshRelay handoff creates the same encrypted device cookie.
3. **Guest event:** the user picks an event. The gateway applies the configured callsign policy, then connects to that event's MeshRelay `/ws/guest` endpoint and proxies only its authorized channels and floor/audio traffic. MeshRelay remains responsible for event expiry, channel access, and guest rules.

## Network requirements

The gateway needs:

- HTTPS access to CloudTAK's `/api/profile` endpoint. Standalone mode uses `CLOUDTAK_API_ORIGIN` or the pinned `CHATTER_ALLOWED_ORIGIN`; Marketplace mode uses `http://api:5000` on the trusted private Compose network.
- Outbound UDP to the configured MeshRelay host and port for MeshRelay account and Authentik sign-ins.
- Outbound HTTPS/WSS to the MeshRelay event host for guest events.
- No public inbound gateway port. Standalone Compose publishes `127.0.0.1:8781`; the Marketplace overlay publishes `127.0.0.1:8782`.

MeshRelay can run on a different machine. Set the private or public UDP `meshRelayHost` in the Chatter administrator panel. The enrollment URL can use a different public hostname. Configure the VM firewall and upstream cloud firewall for outbound gateway traffic as needed; do not open UDP inbound to the Chatter gateway.

## Same-origin proxy

For standalone deployments, proxy these CloudTAK paths to `127.0.0.1:8781`, preserving the path and forwarding `Authorization`:

```caddyfile
@chatter path /chatter /chatter/*
reverse_proxy @chatter 127.0.0.1:8781
```

The gateway uses CloudTAK's exact HTTPS `Origin` for state-changing requests and WebSocket upgrades. If `CHATTER_ALLOWED_ORIGIN` is unset, it compares the browser origin with the forwarded HTTPS scheme and original host; this is intended for the loopback-only gateway behind Caddy. Keep all `/chatter` paths on the CloudTAK origin. The API and callback routes include `/chatter/config`, `/chatter/admin/config`, `/chatter/device/login`, `/chatter/device/claim`, `/chatter/device/logout`, `/chatter/enrollment/start`, `/chatter/enroll/complete`, `/chatter/enroll-complete.js`, and `/chatter/ptt-audio-worklet.js`. The WebSocket path is `/chatter/ws`.

## Storage and cookie binding

The runtime mobile beta uses separate `/chatter/mobile/*` routes on the same
configured CloudTAK HTTPS server. Its requests use a verified CloudTAK session
and an expiring encrypted device receipt stored in the app. Browser routes keep
the same-origin cookie flow. For deployment and device checks, see
[MOBILE-BETA.md](../MOBILE-BETA.md).

The persistent Compose volume stores an AES-256-GCM key and administrator configuration. Browser MeshRelay credentials are encrypted in `HttpOnly`, `Secure`, `SameSite=Strict` cookies whose names are HMAC-bound to the verified CloudTAK username. Saved device cookies also include the configured MeshRelay host, port, and fingerprint; changing any of those invalidates the old binding and requires sign-in again. Keep the gateway volume during updates. Back up the volume securely because it contains the cookie key and guest invitation links.

The gateway does not log request bodies, CloudTAK bearer tokens, MeshRelay passwords, enrollment codes, device keys, or guest invitation tokens. Treat `.env` as private and do not add it to Git.

The gateway sends a WebSocket ping every 25 seconds so idle HTTPS proxies do not close an otherwise healthy browser connection. If the browser or mobile OS suspends the page or network, Chatter retries when the page becomes active or the network returns. Web browsers do not provide a general background-audio guarantee while a phone screen is locked; uninterrupted lock-screen listening requires a supported native audio service.

The container runs as the unprivileged Node user with a read-only root filesystem, all Linux capabilities dropped, and privilege escalation disabled. `/data` is the one persistent writable mount.
