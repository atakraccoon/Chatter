> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](INSTALL.md).

# VM deploy and dev-test steps

## TAK Portal Marketplace install

For the prepared Marketplace flow, install Chatter from the CloudTAK Marketplace, then click **Deploy To Caddy** on its card. TAK Portal starts the Chatter gateway sidecar, keeps its settings in a persistent Docker volume, adds the `/chatter` HTTP and WebSocket routes to the CloudTAK Caddy site, and reloads Caddy. No manual Caddy include or gateway `.env` edit is required for this path. Once `/chatter/healthz` returns `{"status":"ready"}`, configure Chatter from its system administrator panel.

This Marketplace path becomes available after Chatter is public and its catalog entry is accepted into TAK Portal's central catalog. The prepared package and validation instructions are in [`marketplace/tak-portal/README.md`](marketplace/tak-portal/README.md).

If moving an existing standalone install, the Marketplace sidecar uses loopback port `8782` while the standalone gateway stays on `8781`, and it reuses the existing `chatter-gateway_chatter_gateway_data` volume. After deploying the Marketplace Caddy route and confirming `/chatter/healthz`, stop the old standalone gateway to free its resources. If the old install used an explicit `CHATTER_DEVICE_COOKIE_KEY` only in `gateway/.env`, users may need to sign in again because Marketplace does not read that untracked secret file; the stored admin settings and guest links remain in the reused Docker volume.

## Standalone development or existing VM install

Set paths and origins for your VM first:

```bash
CLOUDTAK_DIR=/home/takwerx/CloudTAK
CHATTER_DIR=/home/ubuntu/Chatter
CLOUDTAK_ORIGIN=https://map.example.org
```

MeshRelay can be on another machine. The gateway needs outbound UDP to its MRS1 host/port and outbound HTTPS/WSS to the guest-event host. The Chatter gateway itself stays loopback-only.

### Install the gateway from the built CloudTAK image

CloudTAK's current `WEB_PLUGINS` installer builds only browser plugin files. After the API build succeeds, this installer extracts the gateway and its audio worklet from the running API image, builds a separate gateway container from those exact files, connects it to CloudTAK's private Docker network, and stores settings in the persistent `chatter-gateway_chatter_gateway_data` volume. MeshRelay host, fingerprint, sign-in options, guest links, and callsign policy are then configured in **Chatter → Administrator**.

The installer does not edit CloudTAK's Compose files or Caddy by default. It publishes only `127.0.0.1:8782`. This is the supported one-command setup for a systemd Caddy host:

```bash
cd /home/ubuntu/Chatter
sudo bash scripts/install-cloudtak-gateway.sh \
  --cloudtak-dir /home/takwerx/CloudTAK \
  --configure-caddy \
  --caddy-site map.example.org
```

It displays the exact Caddy include and asks you to type `add route` before writing anything. It only supports an active systemd Caddy service whose main Caddyfile imports `/etc/caddy/sites.d/map.example.org/*.caddy`. It validates the full Caddyfile and reloads Caddy after confirmation. If a previous Chatter include already exists, it refuses to replace it unless you also pass `--replace-caddy-route`; then it shows the existing contents, creates a timestamped backup, and asks you to type `replace route`. If the import is absent, Caddy runs in a container, or Caddy uses another layout, the installer leaves Caddy unchanged and prints the route for your existing owner-approved configuration process.

For a Caddy route change handled separately, run the installer without `--configure-caddy`; it still starts and health-checks the gateway, and prints the exact route. The route must preserve `/chatter` and `/chatter/*`, including `/chatter/ws`.

If a standalone Chatter gateway already uses the shared data volume, stop that service before installing the sidecar. The installer refuses to mount the same live volume in two gateway containers:

```bash
cd /home/ubuntu/Chatter/gateway
sudo docker compose --project-name chatter-gateway stop
```

The named volume remains intact. The next installer run reuses it, preserving administrator settings, guest invitation URLs, and encrypted device-cookie keys. Running the installer after a later CloudTAK API build refreshes the sidecar from the new API image and preserves the same volume.

This extra installer step cannot be removed by Chatter alone: CloudTAK's current build-time plugin system does not start backend services or alter proxy routes. A future upstream CloudTAK or TAK Portal deployment hook can make the gateway installation part of the Marketplace transaction. Caddy changes should still be shown and explicitly approved by the host owner.

## 1. Update Chatter

```bash
cd "$CHATTER_DIR"
git fetch origin
git checkout main
git pull --ff-only origin main
git rev-parse --short HEAD
```

Keep `gateway/.env` and the Compose volume named `chatter_gateway_data`. The volume stores the gateway encryption key and administrator configuration.

## 2. Start the gateway (manual development path)

Create the env file once, then set the exact CloudTAK origin:

```bash
cd "$CHATTER_DIR/gateway"
if [ ! -f .env ]; then install -m 0600 .env.example .env; fi
nano .env
```

At minimum set:

```dotenv
CHATTER_GATEWAY_PORT=8080
CHATTER_ALLOWED_ORIGIN=https://map.example.org
```

The cookie-encryption key is generated and saved in the persistent Docker volume the first time the gateway starts. You can also seed MeshRelay settings in `.env`, but the CloudTAK administrator panel is the main configuration surface.

Build and start the gateway:

```bash
sudo docker compose --project-name chatter-gateway up -d --build --force-recreate
sudo docker compose --project-name chatter-gateway ps
curl --fail http://127.0.0.1:8781/healthz
```

Do not open port 8781 in UFW. It is bound to localhost.

## 3. Add the Caddy route (manual development path)

Create the include under the site folder imported by your CloudTAK site block:

```bash
sudo install -d -m 0755 /etc/caddy/sites.d/map.example.org
sudo tee /etc/caddy/sites.d/map.example.org/10-chatter.caddy >/dev/null <<'EOF'
@chatter path /chatter /chatter/*
reverse_proxy @chatter 127.0.0.1:8781
EOF
sudo chmod 0644 /etc/caddy/sites.d/map.example.org/10-chatter.caddy
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Use your actual CloudTAK host and site include directory. The route must preserve `/chatter` paths; the WebSocket path is `/chatter/ws`. For Marketplace installs, use **Deploy To Caddy** instead of adding this include manually.

## 4. Build CloudTAK with Chatter

Set the Chatter URL in the CloudTAK checkout's `.env`, keeping the other plugin URLs in the comma-separated list:

```dotenv
WEB_PLUGINS=git@github.com:YOUR-ORG/Chatter.git#main
```

Load the private repository's read-only deploy key into the SSH agent for the account running Docker. On the VM, use the key file you already configured, for example:

```bash
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/id_ed25519_chatter
ssh-add -l
git ls-remote git@github.com:YOUR-ORG/Chatter.git refs/heads/main
```

Then build the API image and restart only after the build succeeds:

```bash
cd "$CLOUDTAK_DIR"
sudo --preserve-env=SSH_AUTH_SOCK docker compose --progress=plain build --no-cache --ssh default api
sudo docker compose up -d api
```

If BuildKit says `invalid empty ssh agent socket`, `SSH_AUTH_SOCK` was not passed to `sudo`. If Git reports `Permission denied (publickey)`, verify the deploy key is read-only and attached to the Chatter repository, then retry the build. A successful host `git ls-remote` alone does not verify the Docker build step.

## 5. Configure Chatter in CloudTAK

Sign in to CloudTAK with a system administrator account and open **Chatter → Administrator → Chatter sign-in setup**. The gateway verifies admin status itself through CloudTAK `/api/profile`.

Set the MeshRelay server host, UDP port (normally `5000`), and exact 64-hex-character server fingerprint. Add the MeshRelay HTTPS `/enroll` URL if Authentik sign-in is enabled. Enable the desired sign-in methods.

For guest events, add a display name and paste the complete HTTPS invite URL from that MeshRelay event's guest QR. The gateway stores it privately and users see only its label. MeshRelay continues to enforce event expiry, permitted channels, and guest restrictions.

Choose whether Chatter uses each user's CloudTAK callsign or asks users to enter one. In user-entered mode, set the prompt label shown above the sign-in methods. CloudTAK callsigns are read from the verified CloudTAK profile; user-entered callsigns are stored in that browser's local storage.

For MeshRelay account and Authentik sign-in, the gateway host must be able to reach the configured MeshRelay UDP address. Authentik's option also requires the Chatter handoff patch on MeshRelay; follow [`meshrelay/README.md`](meshrelay/README.md) once for a new MeshRelay server. Guest events require the gateway host to reach the MeshRelay event URL over WSS.

## 6. Dev-test all sign-in paths

Use test accounts and a disposable guest event:

1. **MeshRelay account:** enter agency, username, and password. Confirm the account connects and the password field clears. Sign out, reload Chatter, and confirm whether the saved device reconnects.
2. **Authentik:** choose **Sign in with Authentik**, complete MeshRelay's OIDC `/enroll` flow, then select **Continue to Chatter**. Confirm the authorized agency channels appear.
3. **Guest:** select the configured event. Confirm only event channels appear, switch one, then test incoming and outgoing audio under the selected callsign policy.
4. Test receiving and transmitting with different callsigns. Confirm your own voice is not played back, the floor state updates, and PTT releases on pointer-up, blur, and tab hide.
5. Sign in as a regular CloudTAK user and verify the administrator settings section and `/chatter/admin/config` API are denied.
6. If using user-entered callsigns, change the callsign while connected and confirm Chatter reconnects with it without signing out.
7. Start listening, background CloudTAK, and wait several minutes. When the browser permits background WebSockets/audio, listening should continue; after a browser or network suspension, bring CloudTAK forward and confirm Chatter reconnects without another sign-in.

Inspect service health and logs if a path fails:

```bash
sudo docker compose --project-name chatter-gateway ps
sudo docker compose --project-name chatter-gateway logs --tail=100
curl --fail http://127.0.0.1:8781/healthz
```

## Future Chatter updates

For each update:

```bash
cd "$CHATTER_DIR"
git pull --ff-only origin main
cd gateway
sudo docker compose --project-name chatter-gateway up -d --build --force-recreate
```

Then point CloudTAK `WEB_PLUGINS` at the desired Chatter release or commit, run the SSH-enabled CloudTAK API build from step 4, and restart the API after a successful build. Keep the gateway `chatter_gateway_data` volume. MeshRelay does not need rebuilding for normal Chatter releases; rebuild it only when its version or the OIDC handoff patch changes.
