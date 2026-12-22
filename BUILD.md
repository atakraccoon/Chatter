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

## 4. Build assets and current behavior

CloudTAK includes `public/chatter/ptt-audio-worklet.js` in the built web assets; the browser loads it from `/chatter/ptt-audio-worklet.js`. Deploy the separate gateway in `gateway/` and proxy its `/chatter/*` routes from the CloudTAK HTTPS origin. MeshRelay v4.20 also needs the OIDC self-enrollment handoff in [`meshrelay/README.md`](meshrelay/README.md). Chatter receives a one-time MeshRelay enrollment code, exchanges it through MRS1, and saves the resulting device key in an encrypted browser cookie; it never collects the Authentik password. The plugin reads the callsign from CloudTAK Settings → Callsign & Device Preferences and applies profile changes to the MeshRelay session. It shows authorized channels, requests microphone permission after a user action, and uses MeshRelay floor control for PTT. Hidden-tab and lock-screen audio are subject to browser and operating-system limits; see [gateway/README.md](gateway/README.md) and [VM-DEPLOY.md](VM-DEPLOY.md).
