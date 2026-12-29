> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](INSTALL.md).

# Build CloudTAK with Chatter

## TAK Portal Marketplace package

The Marketplace package definition is in [`marketplace/tak-portal`](marketplace/tak-portal/README.md). It is prepared for the TAK Portal CloudTAK Marketplace, but it is not a live central catalog entry yet. TAK Portal maintainers must add `catalog-entry.json` to their `catalog/cloudtak-plugins.json` after Chatter is public.

After that catalog change, the Marketplace install will clone one Chatter ref, copy the build-time web plugin into the CloudTAK checkout, build and start the gateway sidecar from the same ref, preserve `/data` in the `chatter-gateway_chatter_gateway_data` volume, and rebuild the CloudTAK API image. Use **Deploy To Caddy** on the Chatter card to let TAK Portal add the `/chatter` and `/chatter/*` routes and reload Caddy. Then use Chatter's system administrator panel to configure MeshRelay and the supported sign-in methods.

The current plugin needs CloudTAK's build-time plugin API, so the catalog entry intentionally has no runtime `bundle` and uses TAK Portal's legacy install path. That path performs one CloudTAK rebuild; gateway and frontend still come from the same Chatter revision.

Before publishing, run:

```sh
npm run test:marketplace
npm run test:gateway-origin
node --check gateway/server.mjs
```

For package-specific install checks, volume migration, and the Caddy health check, see [`marketplace/tak-portal/README.md`](marketplace/tak-portal/README.md).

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

The CloudTAK API image contains the web plugin. CloudTAK's current `WEB_PLUGINS` build does not start backend services or configure the HTTPS proxy. After the API container is running, use the installer to extract the gateway files from that exact image, build a separate container, and connect it to the CloudTAK private Docker network:

```bash
cd /path/to/Chatter
sudo bash scripts/install-cloudtak-gateway.sh \
  --cloudtak-dir /path/to/CloudTAK \
  --configure-caddy \
  --caddy-site YOUR_CLOUDTAK_HOST
```

The installer starts the gateway on loopback port `8782` and reuses the persistent `chatter-gateway_chatter_gateway_data` volume. By default it leaves Caddy unchanged. The explicit `--configure-caddy` option works only when systemd Caddy imports `/etc/caddy/sites.d/YOUR_CLOUDTAK_HOST/*.caddy`; it shows the exact route and waits for the operator to type `add route`, then validates and reloads Caddy. For containerized Caddy or another layout, use its owner-approved deployment method and route `/chatter` plus `/chatter/*` (including `/chatter/ws`) to the gateway while preserving the path. Do not expose port 8782 publicly.

To install the gateway without asking the script to configure Caddy, omit `--configure-caddy` and `--caddy-site`. The script prints the route after the gateway health check. Keep the data volume: it stores administrator settings, guest invite links, and the key used to encrypt per-user MeshRelay browser cookies. See [gateway/README.md](gateway/README.md) and [VM-DEPLOY.md](VM-DEPLOY.md).

After both parts are running, sign in as a CloudTAK system administrator, open **Chatter → Administrator → Chatter sign-in setup**, add the MeshRelay host, port, and pinned fingerprint, then enable the desired user sign-in methods. The Authentik option needs MeshRelay's patched v4.20 enrollment handoff in [`meshrelay/README.md`](meshrelay/README.md). Guest events need their HTTPS invite links entered in this Chatter panel. The gateway checks admin access against CloudTAK `/api/profile`; the browser's admin view is only a convenience.

## 5. Current behavior and build boundaries

The user choices are MeshRelay agency/username/password, Authentik-backed MeshRelay self-enrollment, and an admin-configured MeshRelay guest event. The Authentik flow does not collect a password in Chatter. Password and one-time enrollment requests go through the same-origin gateway; the gateway does not log those request bodies or persist passwords. Saved device keys are encrypted in an `HttpOnly`, `Secure`, `SameSite=Strict` per-user cookie and bound to the CloudTAK username plus the configured MeshRelay host, port, and server fingerprint.

The plugin reads the callsign from CloudTAK Settings → Callsign & Device Preferences, shows the channels MeshRelay authorizes, and uses its floor-control protocol for PTT. The guest path uses MeshRelay's `/ws/guest` WebSocket and Opus wire format. Browser audio can be paused in the background; phone lock-screen PTT and physical volume-button support are not guaranteed by this web build.

Changing the plugin frontend requires rebuilding the CloudTAK API image. The installer then refreshes the gateway from the newly built image while keeping its data volume. `WEB_PLUGINS` handles only the CloudTAK web plugin; the separate installer handles the gateway. TAK Portal Marketplace can install both from one Chatter ref and offers Caddy routing as a separate, visible action. That integration becomes available after the Chatter repository is public and the catalog entry is accepted into the central TAK Portal catalog.
