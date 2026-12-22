# Build CloudTAK with Chatter

CloudTAK plugins are cloned and compiled into the `api` image at build time. Use the same CloudTAK source checkout and Docker Compose workflow that runs your deployment.

## 1. Prepare the Chatter repository

Push this plugin repository to a private GitHub repository. The repository root must contain `index.ts`, `package.json`, and `lib/VoicePanel.vue`; CloudTAK looks for `index.ts` at the root of each cloned plugin directory.

Pin a release tag or commit in the URL. Example below; replace the owner, repository, and ref:

```dotenv
WEB_PLUGINS=git@github.com:YOUR-ORG/cloudtak-chatter.git#v0.1.0
```

If the deployment already has other plugins, keep them as a comma-separated list:

```dotenv
WEB_PLUGINS=https://github.com/org/other-plugin.git#v1.2.0,git@github.com:YOUR-ORG/cloudtak-chatter.git#v0.1.0
```

Put `WEB_PLUGINS` in the CloudTAK checkout's `.env` file. Do not put a GitHub password or personal access token in the URL or `.env`; those values can be exposed through build configuration and logs.

## 2. Rebuild the API image

From the root of the CloudTAK checkout on the server:

```sh
docker compose build api
./cloudtak.sh start
```

Then open CloudTAK and confirm that **Chatter** appears in the menu. A browser hard refresh may be needed after the rebuilt image is running.

CloudTAK also supports `./cloudtak.sh install` and `./cloudtak.sh update`; both read `WEB_PLUGINS` from `.env`. Each plugin-set change requires an API image rebuild.

## 3. Ensure a private repo can be cloned during the build

CloudTAK's documented plugin setting supplies Git URLs to its build-time plugin installer. The CloudTAK docs do not specify how credentials for private plugin repositories are passed into that clone step. Check both layers:

1. **Check GitHub access from the same account that runs the build.** Prefer a GitHub deploy key with read-only access to this repository. For an SSH URL, load the key into that account's SSH agent and verify the repository/ref can be listed:

   ```sh
   ssh-add -l
   git ls-remote git@github.com:YOUR-ORG/cloudtak-chatter.git refs/tags/v0.1.0
   ```

   If `ssh-add -l` reports no identities, add the deploy key to the agent first. Never copy the private key into the repository, `.env`, Dockerfile, or image.

2. **Verify the actual Docker build can clone it.** Run:

   ```sh
   docker compose build --progress=plain api
   ```

   Confirm the output shows the Chatter repository fetched at the pinned ref and that the build completes. A successful `git ls-remote` on the host alone does not prove Docker's build step has access to the SSH agent.

If the build reports `Permission denied (publickey)` or an authentication error, the plugin build step is not receiving credentials. Do not work around that by putting a token in `WEB_PLUGINS`. Configure the CloudTAK/InfraTAK build environment to forward a read-only deploy key to the plugin-clone step, or use that deployment's documented private-plugin mechanism. Re-run the full Docker build to verify access from inside the actual build path.

When infraTAK invokes the build, the same requirement applies to the process that performs the clone: the host user's successful GitHub access is not enough unless the infraTAK build runner receives the deploy key. Check the InfraTAK build log for the private repository fetch before relying on the deployed image.

## 4. Start the gateway and proxy it through CloudTAK

The CloudTAK API image contains the web plugin. The gateway is a separate container built from the same Chatter release; build and restart it after changing files under `gateway/`, `gateway/enroll-complete.js`, `gateway/mrs1.mjs`, or the shared audio worklet:

```sh
cd /path/to/Chatter/gateway
sudo docker compose --project-name chatter-gateway up -d --build --force-recreate
sudo docker compose --project-name chatter-gateway ps
curl --fail http://127.0.0.1:8781/healthz
```

Keep the `chatter_gateway_data` volume. It stores administrator settings, guest invite links, and the key used to encrypt per-user MeshRelay browser cookies. Point the CloudTAK HTTPS proxy at `127.0.0.1:8781` for `/chatter/*`, including `/chatter/ws`; do not expose the gateway port publicly. Set `CHATTER_ALLOWED_ORIGIN` in `gateway/.env` to the exact CloudTAK HTTPS origin. See [gateway/README.md](gateway/README.md) and [VM-DEPLOY.md](VM-DEPLOY.md).

After both parts are running, sign in as a CloudTAK system administrator, open **Chatter → Administrator → Chatter sign-in setup**, add the MeshRelay host, port, and pinned fingerprint, then enable the desired user sign-in methods. The Authentik option needs MeshRelay's patched v4.20 enrollment handoff in [`meshrelay/README.md`](meshrelay/README.md). Guest events need their HTTPS invite links entered in this Chatter panel. The gateway checks admin access against CloudTAK `/api/profile`; the browser's admin view is only a convenience.

## 5. Current behavior and build boundaries

The user choices are MeshRelay agency/username/password, Authentik-backed MeshRelay self-enrollment, and an admin-configured MeshRelay guest event. The Authentik flow does not collect a password in Chatter. Password and one-time enrollment requests go through the same-origin gateway; the gateway does not log those request bodies or persist passwords. Saved device keys are encrypted in an `HttpOnly`, `Secure`, `SameSite=Strict` per-user cookie and bound to the CloudTAK username plus the configured MeshRelay host, port, and server fingerprint.

The plugin reads the callsign from CloudTAK Settings → Callsign & Device Preferences, shows the channels MeshRelay authorizes, and uses its floor-control protocol for PTT. The guest path uses MeshRelay's `/ws/guest` WebSocket and Opus wire format. Browser audio can be paused in the background; phone lock-screen PTT and physical volume-button support are not guaranteed by this web build.

Changing the plugin frontend requires rebuilding the CloudTAK API image. Changing gateway code requires rebuilding the gateway container. Both images must use the same Chatter release. The standard `WEB_PLUGINS` setting only handles the CloudTAK plugin image; a future one-button Tak Portal Marketplace install needs an accompanying gateway deployment/upgrade hook and persistent volume management. Do not advertise it as a one-click complete install until that marketplace integration exists.
