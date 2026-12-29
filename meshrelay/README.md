> **Archived experiment:** Do not apply this patch for the runtime candidate.
> Chatter targets an unmodified MeshRelayServer; see [INSTALL.md](../INSTALL.md).

> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](../INSTALL.md).

# MeshRelay v4.20 Chatter handoff

MeshRelayServer v4.20 already has OIDC-backed `/enroll`. Its page authenticates with the configured OIDC provider, links the verified `sub` to the directory-synced MeshRelay account, and issues a one-time phone code. Chatter uses the regular MRS1 device credential after that first exchange.

The upstream page displays a QR and manual instructions. This patch adds **Continue to Chatter** on the code page. The button redirects to the exact CloudTAK HTTPS origin configured for MeshRelay and carries the one-time code only in the URL fragment. The Chatter callback removes that fragment immediately and posts the code to its same-origin gateway. No Authentik password or ID/access token is sent to Chatter.

## Apply to the MeshRelay source checkout

This patch is for MeshRelayServer tag `v4.20.0`. It changes `self_enroll.go` and installs the handoff script under the source `web/enroll/` directory.

Set these paths to your local checkouts, then run the patch from the MeshRelay source directory:

```bash
CHATTER_SOURCE=/path/to/Chatter
MESHRELAY_SOURCE=/path/to/MeshRelayServer-v4.20.0
cd "$MESHRELAY_SOURCE"
python3 "$CHATTER_SOURCE/meshrelay/apply-v4.20.0-chatter-handoff.py"
git diff -- self_enroll.go
sed -n '1,120p' web/enroll/chatter-handoff.js
```

Configure the exact CloudTAK origin allowed by the MeshRelay code page with a systemd drop-in:

```bash
sudo install -d -m 0755 /etc/systemd/system/ptt-server.service.d
sudo tee /etc/systemd/system/ptt-server.service.d/10-chatter.conf >/dev/null <<'EOF'
[Service]
Environment=MESHRELAY_CHATTER_ORIGIN=https://cloudtak.example.com
EOF
sudo chmod 0644 /etc/systemd/system/ptt-server.service.d/10-chatter.conf
```

Replace the example origin with your CloudTAK HTTPS origin, without a path or trailing slash. MeshRelay exposes the handoff button only when this value is a valid exact HTTPS origin. The script does not let a browser supply its own target origin.

Keep the existing CSP setting that allows the configured OIDC provider in `form-action`. This handoff does not change that setting. Do not remove the existing OIDC configuration or self-enrollment policy.

## Rebuild and install the server

For an ARM64 server, build with the same Go container approach used for the v4.20 server patch:

```bash
cd "$MESHRELAY_SOURCE"
sudo docker run --rm --platform linux/arm64 \
  -v "$PWD:/src" -w /src golang:1.26.11-bookworm \
  sh -c 'GOFLAGS=-mod=readonly CGO_ENABLED=0 GOOS=linux GOARCH=arm64 /usr/local/go/bin/go build -trimpath -buildvcs=false -ldflags "-X main.Version=v4.20.0" -o /src/ptt-server-chatter .'
file ptt-server-chatter
```

Set `MESHRELAY_INSTALL_DIR` to the installation root used by the running service. Back up the current binary, install the new one and static script, then restart:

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

Confirm `MESHRELAY_INSTALL_DIR/web` is the web directory used by the running service. If MeshRelay is upgraded or an infrastructure tool reinstalls a managed version, apply an equivalent handoff change to that version before using this sign-in flow.

## User flow

1. Open Chatter and choose **Sign in with Authentik**.
2. On the MeshRelay page, sign in through Authentik and press **Show my code**.
3. Press **Continue to Chatter**. Chatter completes the one-time MRS1 exchange, saves the MeshRelay device key in its encrypted browser cookie, and opens the authorized channel list.

A MeshRelay refusal means its OIDC subject link, self-enrollment switch, agency policy, or account status needs attention. Chatter does not bypass those checks.
