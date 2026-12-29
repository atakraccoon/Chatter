> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](INSTALL.md).

# Chatter runtime rebuild: development status

This development revision targets the stock CloudTAK web, iOS and Android
clients with CloudTAK, TAK Portal and MeshRelay on the same InfraTAK machine.
It uses a separately running Chatter gateway. No MeshRelayServer patch or
CloudTAK source change is needed by the new runtime enrollment flow.

The implementation is **not yet a public release**: it has only been checked
against a simulated MeshRelay session, and the stock mobile apps and unmodified
MeshRelayServer have not yet been tested end to end. Screen-off listening and
dedicated Bluetooth PTT are not promised by this runtime plugin.

## Components

- A runtime `.tar.gz` bundle uploaded through CloudTAK's Admin → Plugins.
- A gateway container that can reach CloudTAK's API and MeshRelay's UDP port.
- HTTPS/WSS access to `/chatter` and `/chatter/*` on the CloudTAK hostname.
- A writable persistent gateway volume holding settings and encryption keys.

The development VM already used the gateway on `127.0.0.1:8782` and a Caddy
route to it. A new host must install a gateway and arrange its route first.
For InfraTAK's preserved Caddy site hook, see [INFRATAK-CADDY.md](INFRATAK-CADDY.md).
Uploading a frontend plugin alone cannot install a container or configure a
host proxy. See [MOBILE-BETA.md](MOBILE-BETA.md) for the existing VM workflow;
use a matching bundle and gateway source from this revision. The existing gateway must be updated;
the old beta does not implement the new manual enrollment endpoint. Do not
start two gateway containers against the same persistent data volume.
The runtime client checks the gateway protocol and tells the user to update an
older gateway. This protocol check is not a substitute for pinning the plugin
and gateway to the same release during installation.

For a fresh host, `scripts/install-cloudtak-gateway.sh --from-source` remains
a development fallback. It starts the gateway without rebuilding CloudTAK;
its `--configure-caddy` option displays the proposed proxy change and asks the
operator before writing. Keep a working proxy route, the gateway's encryption
key, and its data volume when updating. `marketplace/tak-portal` contains a
hidden proposal, not a finished Marketplace installer.

## Configure

Sign in to CloudTAK as a system administrator, open Chatter, and expand
**Administrator settings**. Enter the MeshRelay host, UDP port, server identity
fingerprint and optional HTTPS `/enroll` URL, then choose sign-in methods and
callsign policy. The host address is resolved from the gateway container. A
MeshRelay service on the same machine is not automatically reachable as
`localhost` from inside a Docker container. Confirm the chosen address works
from the gateway network.

The standard MeshRelay self-enrollment feature and organization sign-in must
already be enabled and working on MeshRelay. For an organization sign-in,
open its regular enrollment page, authenticate, and choose **Show my code**.
Enter the agency, username and one-time code in Chatter. Chatter exchanges it
with MeshRelay and keeps the returned device credential bound to the signed-in
CloudTAK user. The one-time code is not stored or logged by Chatter.

The gateway validates the MeshRelay server against the administrator-pinned
fingerprint. The manually entered code proves possession of that code; it does
not verify that the person owns the CloudTAK identity independently. Code
issuance and device limits are controlled by MeshRelay. A stock MeshRelay
version must support the normal page and device-key exchange; that compatibility
is a release test, not an assumption.

## Audio and panel update (0.3.0-dev.5)

The runtime interface places PTT and the current channel above the channel,
PTT, audio, and account controls. Its connection and microphone indicators are
separate: if a reconnect keeps the microphone open, the indicator reports that
and provides a control to turn it off. Signing out stops Chatter's tracks.

Audio settings include an output selector when the browser exposes an output
routing API, with a system-default fallback. The output choice is kept for the
current Chatter session and reapplied when the microphone is changed; it is not
persisted across sign-out. Device permissions and mobile operating systems can
limit or hide output choices. Test on each physical device and do not treat a
microphone-off indicator as a statement about other apps or CloudTAK plugins.

The dev.5 runtime tries the browser's native WebCodecs Opus decoder first.
If native decoding is unavailable, it tries the bundled WebAssembly decoder.
That fallback needs a CSP that permits WebAssembly; if both decoders are
unavailable, Chatter reports an incoming audio warning. The dev.5 UI uses the same gateway
protocol and gateway/worklet files as the installed 0.3.0-dev.1-r1 guided
package. For an existing installation, build and upload the dev.5 runtime
bundle and activate it in the client; do not run the fresh installer again or
replace the gateway data volume.

## Development testing

1. Build the gateway from this source, retaining the existing data volume and
   explicitly approved `/chatter/*` route.
2. Upload `chatter-mobile-0.3.0-dev.5.tar.gz` in CloudTAK's plugin manager,
   enable it and open Chatter in a stock client.
3. Configure the gateway in Chatter's administrator settings. Use an unmodified
   MeshRelay installation and a test account.
4. Test the one-time code flow, MeshRelay password login, and guest event
   separately where enabled. Switch channels and test audio in both directions
   with distinct callsigns. Repeat with a web browser, Android and iOS.
5. Test restarts, reconnect, session changes and device removal. Confirm that
   invalid credentials, a non-admin user and a different CloudTAK account are
   rejected as appropriate.

The local automated tests simulate MeshRelay; they do not establish audio or
identity-provider compatibility on physical phones. Use the official
`npm run build:runtime` tooling for a release build and verify the archive and
matching gateway revision before distribution.

## Release blockers

- Confirm both audio directions, permissions and speaker/headset routing on
  real iOS and Android devices, plus current supported web browsers.
- Test the code flow against supported, **unmodified** MeshRelay versions.
  The old v4.20 handoff patch and its CSP workaround are not dependencies of
  the new design; an upstream version's own OIDC configuration must work.
- Build and test a guided, version-pinned gateway installer, including proxy
  review, upgrade, rollback, recovery and a safe migration from the beta.
- Add a strict TAK Portal hybrid installation path that does not rebuild or
  silently fall back to modifying CloudTAK, and pins the gateway and bundle to
  one release. See [the Marketplace proposal](marketplace/tak-portal/README.md).
- Complete security review, verify plugin version compatibility, publish
  notices and choose the project's license before public distribution.
