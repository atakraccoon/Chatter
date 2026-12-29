> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](INSTALL.md).

# Test the Chatter runtime development build

Build the `0.3.0-dev.5` runtime bundle from this source before installing it.
The previously packaged `0.3.0-dev.2` archive still tries the WebAssembly
decoder first and will reproduce the CSP error. This build targets CloudTAK
14.10 or newer and tests voice while the app is visible.
Download the official CloudTAK app from the App Store or Google Play.
Connect it to the same HTTPS CloudTAK server where you upload the bundle.

## Existing guided installations

If the 0.3.0-dev.1-r1 guided gateway is already running, keep its data and
Caddy route. The dev.5 runtime plugin uses the same gateway protocol and
unchanged gateway/worklet files. Skip the gateway rebuild below; build and
upload the `chatter-mobile-0.3.0-dev.5.tar.gz` runtime bundle and enable it on
the client. The fresh dev.2-r2 guided installer is for a new installation,
not an upgrade, and does not include this audio change.

## 1. Update the Chatter gateway

If Chatter already works in your browser, keep its existing proxy route,
gateway port, Compose project, and data volume. The beta adds mobile routes
under the existing `/chatter/*` prefix.

On the CloudTAK VM, download and extract the matching source ZIP. Set the
path for the build to the directory containing this guide:

```sh
export CHATTER_BETA_SOURCE="$(realpath ~/chatter-runtime-0.3.0-dev.5-source)"
```

Choose the command for how your gateway was installed. The override points
Docker at the extracted source for this rebuild and keeps the project's
existing settings and data volume.

### TAK Portal marketplace sidecar on the dev VM

```sh
cd /home/takwerx/CloudTAK

sudo --preserve-env=CHATTER_BETA_SOURCE docker compose --project-name cloudtak \
  -f docker-compose.yml \
  -f docker-compose.override.yml \
  -f docker-compose.custom.yml \
  -f cloudtak-marketplace-plugins/chatter/marketplace/tak-portal/compose.plugin-chatter.yml \
  -f "$CHATTER_BETA_SOURCE/runtime/gateway-source.override.yml" \
  up -d --build --no-deps --wait chatter-gateway
```

On a different host, use its CloudTAK directory and the same set of Compose
files that normally runs its Chatter sidecar, adding the beta override last.

### Standalone Chatter Compose project

Use your existing Chatter checkout with its current `gateway/.env`:

```sh
cd ~/Chatter/gateway

sudo --preserve-env=CHATTER_BETA_SOURCE docker compose --project-name chatter-gateway \
  -f compose.yaml \
  -f "$CHATTER_BETA_SOURCE/runtime/gateway-source.override.yml" \
  up -d --build --no-deps --wait chatter-gateway
```

### Gateway installed by the Chatter installer

If your gateway uses `/var/lib/cloudtak-chatter/compose.yml`, run:

```sh
sudo bash "$CHATTER_BETA_SOURCE/scripts/install-cloudtak-gateway.sh" \
  --cloudtak-dir /home/takwerx/CloudTAK \
  --from-source "$CHATTER_BETA_SOURCE"
```

This method can also install a gateway on a server that has no gateway yet.
For a new installation, have the proxy owner route `/chatter` and
`/chatter/*` to the loopback gateway. InfraTAK operators can follow
[INFRATAK-CADDY.md](INFRATAK-CADDY.md). These commands leave the current Caddy configuration
alone. There is no CloudTAK API image rebuild for the runtime bundle.

### Check the gateway

Run this against your CloudTAK HTTPS site. Replace `map.example.org` with your host.

```sh
curl -i -H 'Origin: capacitor://localhost' \
  https://map.example.org/chatter/mobile/config
```

Expect **401** with a JSON message asking you to sign in to CloudTAK and an
`Access-Control-Allow-Origin: capacitor://localhost` header. That response
means the new gateway route is present. The command deliberately sends no
session. A 404 or HTML response points to the proxy or an older gateway image.

## 2. Upload and enable the plug-in

1. Sign in to the server in a browser as a CloudTAK system administrator.
2. In **Admin → Plugins**, upload `chatter-mobile-0.3.0-dev.5.tar.gz` and enable
   **Chatter Mobile Beta**.
3. In the official CloudTAK app, sign in to that server. Open **Settings →
   Plugins**, install **Chatter Mobile Beta**, and open **Chatter** in the main
   menu. If CloudTAK offers **Restart to update**, use it before testing.
4. On first-time installs, expand **Administrator settings** inside Chatter.
   Enter the MeshRelay host, UDP port, and pinned fingerprint. Enable MeshRelay
   account sign-in, then save. For subsequent beta uploads bump the bundle
   version. CloudTAK rejects an upload of a version it already holds.

You can keep using the existing build-time Chatter in the server's web app.
Use one Chatter installation per client. The runtime and build-time versions
use the same gateway administrator settings.

## 3. Run a two-way voice check

1. In the app, use **MeshRelay account sign-in** and enter a MeshRelay test
   account's agency, username, and password. Join a channel where you can test.
2. Tap **Enable microphone and speaker** and grant the app access. Confirm that
   Chatter shows **Microphone ready**.
3. On the other device, open MeshRelay using a different account/callsign and
   the same channel. Transmit from that device first. Chatter should show
   **Receiving** and play the audio.
4. Hold **Hold to talk** in Chatter, wait until it turns red, and speak.
   Release the button and confirm MeshRelay heard you and stops showing your
   transmission. Try both directions again after switching channels.
5. Choose **Back to map** and repeat with the map PTT control. To test tap mode
   or a different corner, open **PTT controls** from the Chatter panel.
6. Repeat on iOS and Android. Record the device model, OS version, CloudTAK
   version, and which direction failed if you hit a problem. Share the
   connection and audio status text without credentials or tokens.

Account audio can use the bundled Opus decoder for receiving. Guest audio uses
the device's WebCodecs support for Opus encoding and decoding. If a guest mode
test fails with a codec warning, use regular MeshRelay account sign-in for the
two-way test.

**Organization sign-in** opens MeshRelay's regular enrollment page. Sign in,
choose **Show my code**, return to Chatter, and enter the agency, username and
one-time code shown there. Chatter exchanges the code for a MeshRelay device
credential. Your CloudTAK token stays in Chatter; the code is sent only to its
configured gateway. Existing browser and mobile MeshRelay devices are separate.
This flow does not use the old MeshRelay handoff patch. Testing against an
unmodified MeshRelay server and both stock apps is still required.

Screen-off listening and dedicated Bluetooth PTT are outside this foreground
beta. Ordinary speaker, microphone and headset audio routing is controlled by
the phone.

## Rebuild the bundle

On a development machine with Node.js 24 or newer and access to npm:

```sh
npm install --prefix runtime
npm run build:runtime
```

The packager writes the uploadable archive in `runtime/dist/`. CloudTAK expects
`manifest.json` and one `index.js` at the root of the archive.

For the dev.5 package, the local builder used for dev.2 is also available
without downloading npm packages:

```sh
npm --prefix runtime run build:offline
node runtime/verify-bundle.mjs
```

This offline builder uses Node's experimental TypeScript stripping and internal
parser. The official `cloudtak-plugin build` remains the intended release
build process.

The earlier supplied beta passed a local test with a simulated MeshRelay
session. The native-first WebCodecs decoder change in `0.3.0-dev.4` still
needs an end-to-end test on the official store apps and MeshRelay. If native
Opus decoding is unavailable, Chatter tries its bundled WebAssembly decoder;
that fallback requires a CSP that permits WebAssembly. See
[runtime/OPUS-NOTICES.md](runtime/OPUS-NOTICES.md) for decoder notices.
