# VM deployment and update steps

These steps are for the current InfraTAK-style VM layout discussed in this project:

- CloudTAK checkout: `/home/takwerx/CloudTAK`
- CloudTAK public origin: `https://map.example.org`
- MeshRelay host: `meshrelay.example.org`
- Chatter GitHub repo: `atakraccoon/Chatter` (private)

Chatter authenticates only with a **locally managed MeshRelay phone account's agency, username, and password**. It does not call Authentik, TAK Portal, LDAP, CloudTAK auth, or directory sync. A directory-managed account without a MeshRelay password cannot use this flow.

## One-time gateway deployment

### 1. Clone Chatter on the VM

Run as the `ubuntu` user, using the read-only GitHub deploy key already authorized for the private repo:

```bash
cd /home/ubuntu
git clone git@github.com:atakraccoon/Chatter.git
```

If `/home/ubuntu/Chatter` already exists, skip the clone. Keep the gateway checkout under `/home/ubuntu`; do not put its `.env` in Git.

### 2. Configure and start the gateway

Get the MeshRelay identity fingerprint from the trusted MeshRelay server dashboard. It is a 64-character hex SHA-256 fingerprint. Then:

```bash
cd /home/ubuntu/Chatter/gateway
cp .env.example .env
nano .env
```

Set these values in `gateway/.env`:

```dotenv
CHATTER_GATEWAY_PORT=8080
CHATTER_ALLOWED_ORIGIN=https://map.example.org
MESHRELAY_HOST=meshrelay.example.org
MESHRELAY_PORT=5000
MESHRELAY_SERVER_FINGERPRINT=PASTE_THE_64_HEX_FINGERPRINT
```

Save, then build and start the gateway:

```bash
sudo docker compose --project-name chatter-gateway up -d --build
sudo docker compose --project-name chatter-gateway ps
curl --fail http://127.0.0.1:8781/healthz
```

The health response should say `"status":"ready"` and `"voiceAvailable":true`. This checks the gateway process only, not MeshRelay credentials, microphone permission, or browser audio. The gateway is bound to loopback port 8781; keep it that way.

### 3. Add the WebSocket route in Caddy

InfraTAK's Caddy include directory keeps user routes separate from its generated Caddyfile. Create this site include on the VM:

```bash
sudo install -d -m 0755 /etc/caddy/sites.d/map.example.org
sudo tee /etc/caddy/sites.d/map.example.org/10-chatter.caddy >/dev/null <<'EOF'
@chatter_ws path /chatter/ws
reverse_proxy @chatter_ws 127.0.0.1:8781
EOF
sudo chmod 0644 /etc/caddy/sites.d/map.example.org/10-chatter.caddy
sudo caddy validate --config /etc/caddy/Caddyfile
```

Then use **InfraTAK → Caddy SSL → Reload** to apply the include. The path must stay `/chatter/ws`; Caddy handles the WebSocket upgrade. If your Caddy page does not report the include as loaded, stop before testing sign-in and inspect the active Caddy config.

### 4. Put the plugin in the CloudTAK build

The VM's CloudTAK build reads `WEB_PLUGINS` from `/home/takwerx/CloudTAK/.env`. Pin it to the commit you are deploying. For this version, use the Chatter commit SHA I give you with the update notice:

```dotenv
WEB_PLUGINS=git@github.com:atakraccoon/Chatter.git#COMMIT_SHA
```

If other plugins are already listed, keep them and add Chatter as another comma-separated URL.

Before a new shell's build, load the deploy key into the SSH agent if needed:

```bash
eval "$(ssh-agent -s)"
ssh-add ~/.ssh/id_ed25519_chatter
git ls-remote git@github.com:atakraccoon/Chatter.git refs/heads/main
```

Then build from the CloudTAK checkout and restart the API only after a successful build:

```bash
cd /home/takwerx/CloudTAK
sudo --preserve-env=SSH_AUTH_SOCK docker compose --progress=plain build --no-cache --ssh default api
sudo docker compose up -d api
```

`--no-cache` makes CloudTAK fetch the pinned plugin commit instead of reusing the earlier `git clone` layer. Confirm **Chatter** appears in CloudTAK. Sign-in keeps an MRS1 session open, joins the first agency channel, displays channel names, and supports switching among listed channels. Enable the microphone in Chatter, grant the browser prompt, then press and hold **Hold to talk**. The gateway requests MeshRelay's floor and sends PCM audio after it is granted. Playback of incoming Opus depends on browser WebCodecs support. Chatter releases PTT when the page is hidden or loses focus; browsers and operating systems can suspend background audio.

## Future Chatter updates

For every update, I will provide the exact new commit SHA and the VM commands. The update pattern is:

1. Update `WEB_PLUGINS` in `/home/takwerx/CloudTAK/.env` to `git@github.com:atakraccoon/Chatter.git#<new-commit-sha>`.
2. Run `sudo --preserve-env=SSH_AUTH_SOCK docker compose --progress=plain build --no-cache --ssh default api` from `/home/takwerx/CloudTAK`.
3. After the build succeeds, run `sudo docker compose up -d api`.
4. If gateway files changed, update `/home/ubuntu/Chatter` to the same commit and run `sudo docker compose --project-name chatter-gateway up -d --build --force-recreate` from `/home/ubuntu/Chatter/gateway`. Leave the existing `gateway/.env` in place.
5. Check the gateway with `curl --fail http://127.0.0.1:8781/healthz` and check its logs with `sudo docker compose --project-name chatter-gateway logs --tail=100`.

Do not overwrite or commit the VM's `gateway/.env`; it contains deployment-specific settings.
