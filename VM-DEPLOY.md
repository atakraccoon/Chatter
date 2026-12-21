# VM deployment and update steps

Set these values to match your host before using the commands:

```bash
CLOUDTAK_DIR=/path/to/CloudTAK
CHATTER_DIR=/path/to/Chatter
MESHRELAY_SOURCE=/path/to/MeshRelayServer-v4.20.0
CLOUDTAK_ORIGIN=https://cloudtak.example.com
MESHRELAY_HOST=meshrelay.example.com
MESHRELAY_ORIGIN=https://meshrelay.example.com
```

Chatter uses MeshRelay's OIDC-backed self-enrollment. Authentik sign-in and the subject-to-account match happen on the MeshRelay page. Chatter receives only the one-time MeshRelay enrollment code, then stores the resulting device key in an encrypted `HttpOnly` cookie for 30 days.

## 1. Update the Chatter checkout

```bash
cd "$CHATTER_DIR"
git fetch origin
git checkout main
git pull --ff-only origin main
git rev-parse --short HEAD
```

Do not overwrite `gateway/.env`; it contains the deployment's server fingerprint and cookie encryption key.

## 2. Add the handoff to MeshRelay v4.20

This is a one-time server change for the v4.20 source checkout. It preserves the existing OIDC and CSP configuration.

```bash
cd "$MESHRELAY_SOURCE"
python3 "$CHATTER_DIR/meshrelay/apply-v4.20.0-chatter-handoff.py"
git diff -- self_enroll.go
```

Set the CloudTAK origin allowed by the MeshRelay code page:

```bash
sudo install -d -m 0755 /etc/systemd/system/ptt-server.service.d
sudo tee /etc/systemd/system/ptt-server.service.d/10-chatter.conf >/dev/null <<EOF
[Service]
Environment=MESHRELAY_CHATTER_ORIGIN=$CLOUDTAK_ORIGIN
EOF
sudo chmod 0644 /etc/systemd/system/ptt-server.service.d/10-chatter.conf
```

Build the patched ARM64 server:

```bash
cd "$MESHRELAY_SOURCE"
sudo docker run --rm --platform linux/arm64 \
  -v "$PWD:/src" -w /src golang:1.26.11-bookworm \
  sh -c 'GOFLAGS=-mod=readonly CGO_ENABLED=0 GOOS=linux GOARCH=arm64 /usr/local/go/bin/go build -trimpath -buildvcs=false -ldflags "-X main.Version=v4.20.0" -o /src/ptt-server-chatter .'
file ptt-server-chatter
```

Set `MESHRELAY_INSTALL_DIR` to the install root used by the service, then back up/install/restart:

```bash
MESHRELAY_INSTALL_DIR=/path/to/meshrelay-install
sudo cp -a "$MESHRELAY_INSTALL_DIR/ptt-server" "$MESHRELAY_INSTALL_DIR/backup/ptt-server-before-chatter-$(date +%Y%m%d%H%M%S)"
sudo systemctl stop ptt-server.service
sudo install -m 0755 ptt-server-chatter "$MESHRELAY_INSTALL_DIR/ptt-server"
sudo install -D -m 0644 web/enroll/chatter-handoff.js "$MESHRELAY_INSTALL_DIR/web/enroll/chatter-handoff.js"
sudo systemctl daemon-reload
sudo systemctl start ptt-server.service
sudo systemctl status ptt-server.service --no-pager
```

Keep the existing OIDC `form-action` CSP allowance and confirm the web directory used by the service before installing the static script.

## 3. Configure and start the gateway

Copy the example only when creating the file for the first time:

```bash
cd "$CHATTER_DIR/gateway"
if [ ! -f .env ]; then cp .env.example .env; fi
openssl rand -hex 32
nano .env
```

Generate a cookie key only when adding `CHATTER_DEVICE_COOKIE_KEY` for the first time. Keep the value private and stable; do not replace it during routine updates. Set:

```dotenv
CHATTER_GATEWAY_PORT=8080
CHATTER_ALLOWED_ORIGIN=https://cloudtak.example.com
MESHRELAY_HOST=meshrelay.example.com
MESHRELAY_PORT=5000
MESHRELAY_ENROLL_URL=https://meshrelay.example.com/enroll
MESHRELAY_SERVER_FINGERPRINT=PASTE_THE_64_HEX_SERVER_FINGERPRINT
CHATTER_DEVICE_COOKIE_KEY=PASTE_THE_64_HEX_RANDOM_VALUE
```

Replace the example hosts and secrets with your own values. Build and start:

```bash
sudo docker compose --project-name chatter-gateway up -d --build --force-recreate
sudo docker compose --project-name chatter-gateway ps
curl --fail http://127.0.0.1:8781/healthz
```

Keep the gateway bound to `127.0.0.1:8781`; do not open that port in UFW.

## 4. Configure the CloudTAK Caddy route

Create or replace the Chatter include for your CloudTAK site:

```bash
sudo tee /etc/caddy/sites.d/cloudtak.example.com/10-chatter.caddy >/dev/null <<'EOF'
@chatter path /chatter/ws /chatter/config /chatter/device/claim /chatter/device/logout /chatter/enroll/complete /chatter/enroll-complete.js
reverse_proxy @chatter 127.0.0.1:8781
EOF
sudo chmod 0644 /etc/caddy/sites.d/cloudtak.example.com/10-chatter.caddy
sudo caddy validate --config /etc/caddy/Caddyfile
```

Then reload Caddy using your deployment's normal process. Keep the paths on the CloudTAK HTTPS host; the gateway verifies that exact origin.

## 5. Rebuild CloudTAK with the plugin

Pin `WEB_PLUGINS` in the CloudTAK checkout's `.env` to the Chatter release commit. Use the repository URL and owner configured for your deployment, for example:

```dotenv
WEB_PLUGINS=git@github.com:YOUR-ORG/Chatter.git#COMMIT_SHA
```

Keep any other plugin URLs in the comma-separated list. Load the read-only GitHub deploy key into the SSH agent if needed and verify the private repository ref:

```bash
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/chatter_deploy_key
ssh-add -l
git ls-remote git@github.com:YOUR-ORG/Chatter.git refs/heads/main
```

Then build the CloudTAK API image and restart it only after a successful build:

```bash
cd "$CLOUDTAK_DIR"
sudo --preserve-env=SSH_AUTH_SOCK docker compose --progress=plain build --no-cache --ssh default api
sudo docker compose up -d api
```

## 6. Verify the sign-in flow

Open Chatter in CloudTAK and choose **Sign in with Authentik**. On the MeshRelay page, sign in, press **Show my code**, then **Continue to Chatter**. Chatter should load the MeshRelay account's authorized channels. Each browser/device needs a first enrollment; later connections on that browser use its saved device cookie.

If the MeshRelay page does not show **Continue to Chatter**, check the systemd drop-in and patched MeshRelay source/build. If the callback fails, inspect the gateway and proxy:

```bash
sudo docker compose --project-name chatter-gateway logs --tail=100
sudo caddy validate --config /etc/caddy/Caddyfile
```

## Future updates

For each Chatter release, use the supplied commit SHA and update notes. In general:

1. Pull the Chatter checkout with `git pull --ff-only origin main`.
2. If gateway code or config schema changed, rebuild with `sudo docker compose --project-name chatter-gateway up -d --build --force-recreate`. Keep `.env` and its cookie key.
3. Set CloudTAK `WEB_PLUGINS` to the new release commit. Run the no-cache SSH-enabled build above, then restart the API after success.
4. Rebuild MeshRelay only when its source patch or server version changes. Keep a binary backup and retain the `MESHRELAY_CHATTER_ORIGIN` systemd drop-in.
5. Confirm `/healthz`, gateway logs, Caddy config, and the Chatter sign-in/channel screen.
