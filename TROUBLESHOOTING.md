# Chatter troubleshooting

Start with the symptom below. These checks apply to the guided runtime
installation in [INSTALL.md](INSTALL.md). Chatter is a beta and has not yet
been validated on every server or phone.

**Before sharing diagnostics:** remove passwords, tokens, cookies, guest invite
URLs (including the part after `#`), private keys, authorization headers, and
personal data. Do not post gateway data files or an unredacted browser HAR.

## Administrator settings do not save

Confirm that you are signed in as a CloudTAK **system administrator** and
that the gateway is running. Check the message in the panel and the gateway
logs below. A saved confirmation means the settings were stored; it does not
confirm that the MeshRelay connection works.

If an older development gateway asks for a MeshRelay enrollment URL even
though organization sign-in is hidden, update to a matching current gateway
and plugin. This issue was fixed before beta.2. Keep the gateway volume and
its backup during the update. If the message persists, include the gateway and
plugin versions in a bug report; do not include credentials or invitation URLs.

## Installer stops before the gateway starts

- **ZIP extraction fails or `unzip` is missing:** Check the ZIP's SHA-256 as
  shown in [INSTALL.md](INSTALL.md#2-download-and-check-the-installer). The
  documented extraction uses Python's standard `zipfile` module; it does not
  need the `unzip` package. Extract into a new directory.
- **Docker or Compose is unavailable:** Run `sudo docker info` and `sudo docker
  compose version`. Resolve the host's Docker installation first; do not add
  Chatter files to CloudTAK's Compose configuration as a workaround.
- **CloudTAK API/network cannot be identified:** The guided installer expects
  exactly one running API container labeled for Compose project `cloudtak` and
  service `api`. It prefers the non-internal `cloudtak_default` network when
  it has the `api` alias. Inspect the actual labels and networks with your
  infrastructure administrator before choosing a different deployment method.
  Multiple networks can be normal.
- **Port 8782 is already in use:** Run `sudo ss -ltnp 'sport = :8782'` on the
  host to identify the listener. Do not stop or remove it until you know what
  uses it.
- **The installer says the same version is already marked installed:** That
  message is based on its local metadata; it does not prove the container is
  healthy. A failed initial build can leave the managed directory behind.
  Inspect the gateway and logs below before retrying or changing anything.

For a guided installation, these commands show the gateway state and recent
logs. The Compose file is created when installation starts:

```sh
sudo docker compose -p chatter-runtime-gateway \
  -f /var/lib/cloudtak-chatter-runtime/compose.yaml ps
sudo docker compose -p chatter-runtime-gateway \
  -f /var/lib/cloudtak-chatter-runtime/compose.yaml logs --tail=100
```

Do not paste unredacted logs publicly. Do not delete the managed directory,
Docker volumes, or old containers just to clear an error; they may contain the
only copy of settings or credentials.

## Gateway health works locally but not through HTTPS

Replace `YOUR_CLOUDTAK_HOST` with your CloudTAK hostname and run on the VM:

```sh
curl -i --max-time 5 http://127.0.0.1:8782/healthz
curl -i --max-time 5 https://YOUR_CLOUDTAK_HOST/chatter/healthz
```

Both should return HTTP 200 and JSON containing `"status":"ready"`. If the
first fails, inspect the gateway container and logs. If the first works but
the second returns HTML, 404, or 502, inspect the HTTPS hostname and proxy route.
These results do not prove sign-in or voice works.

For stock mobile apps, this additional request intentionally omits a CloudTAK
token:

```sh
curl -i --max-time 5 -H 'Origin: capacitor://localhost' \
  https://YOUR_CLOUDTAK_HOST/chatter/mobile/config
```

A 401 JSON response with `Access-Control-Allow-Origin: capacitor://localhost`
is expected for this unauthenticated check. A different result warrants a
review of the route and gateway version. See the [Caddy route guide](INFRATAK-CADDY.md).

## Caddy validation or reload fails

The guided installer can add one site include after confirmation. The
[Caddy guide](INFRATAK-CADDY.md) explains the InfraTAK site hook and how to
inspect it. A duplicate matcher or competing Chatter route must be resolved
before reloading; do not add another copy of the route.

If you have changed Caddy configuration, validate before reloading:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

`Valid configuration` means the file passed validation; warnings about unused
imports or formatting are not themselves validation errors. If validation or
reload fails, inspect the specific error and the running service. Avoid editing
InfraTAK's generated site block or weakening CloudTAK's security policy as a
general troubleshooting step.

## I cannot see Chatter or an expected sign-in option

1. Confirm the matching plugin archive was uploaded and enabled under
   **Admin → Plugins**. On the client, check **Settings → Plugins** and restart
   CloudTAK if prompted.
2. After an update, a version label alone may not prove the new bundle is
   running. An in-place upload can leave old code running. Back up any
   CloudTAK plugin settings, remove the old
   Chatter plugin record, upload the matching new archive, and enable it again
   on the client. Keep the gateway volumes.
3. In Chatter, use **Reload connection options**. Ask a CloudTAK system
   administrator to check the saved account and guest options and, for guests,
   the event and its expiration. Guests still need a CloudTAK login.
4. **Administrator settings** appears only to a CloudTAK system administrator.
   Organization/Authentik sign-in is intentionally hidden in this beta.

## Sign-in fails or no voice channels appear

- For an account, check the MeshRelay agency, username, password, account
  status, channel permissions, and whether the administrator enabled account
  sign-in. Avoid posting the credentials or repeated guesses in an issue.
- Confirm the host name and UDP port are reachable **from the gateway**. On
  the same VM, `127.0.0.1` inside the gateway container is the container itself.
  Ask the MeshRelay administrator to verify the 64-character voice-server
  fingerprint; do not substitute the HTTPS certificate fingerprint.
- For a guest, the administrator must supply an active MeshRelay **web** guest
  invitation and enable guest events. The gateway needs HTTPS/WebSocket access
  to the invitation's host. Check that the event allows the intended channel.
- A successful Chatter health check or a WebSocket upgrade does not guarantee
  MeshRelay authentication, channel authorization, or two-way voice.
- A temporary **too many sign-ins** response means the gateway has reached a
  safety limit. Wait briefly and retry; if it persists, inspect gateway logs
  and review proxy protections with your server administrator.

## Guest link works in a browser but Chatter cannot connect

A browser may have an existing Authentik session while the gateway does not.
If the guest WebSocket request gets **HTTP 302** to an identity-provider
sign-in page, the reverse proxy is intercepting the connection before it
reaches MeshRelay. A working browser link alone does not prove the gateway
can connect. Do not paste invitation links, redirect queries, or cookies into
an issue.

On a recognized same-host InfraTAK installation, run the current guided
installer with `--guest-route-only`, choose the hostname in the MeshRelay guest link, and review
and approve the narrow guest route. See the [installation guide](INSTALL.md#configure-guest-routing-without-updating-the-gateway)
and [Caddy guide](INFRATAK-CADDY.md#meshrelay-guest-websocket-route). After
reloading Caddy, test a guest connection and audio in both directions and check
that the dashboard still requires sign-in. An HTTP 101 WebSocket upgrade shows
the proxy reached a WebSocket endpoint; it does not prove invitation or audio
success. Other redirects, TLS failures, unsupported layouts, and authorization
errors need separate diagnosis.

## Microphone, PTT, or speaker does not work

1. On each device, confirm Chatter is connected and on the same authorized
   voice channel. Select **Enable microphone and speaker** and grant microphone
   permission in the app/browser and operating system.
2. In **Audio settings**, choose the intended microphone and output if they are
   offered. Otherwise use the operating system's audio output. Check volume and
   headphone/Bluetooth routing on both devices.
3. Try a short transmission in each direction with separate devices. Watch
   whether PTT requests, receives, or is denied the channel; release it after
   speaking. Toggle mode requires a second tap to stop.
4. Keep CloudTAK open during the test. Background audio, screen-off receive,
   and Bluetooth hardware PTT are not established capabilities of this build.
5. If audio produces a `WebAssembly.compile()` content-security-policy error,
   first verify the actual plugin bundle being executed; a new version label
   alone may not prove the new bundle is running. Capture the
   redacted error and versions; do not add `unsafe-eval` as a routine fix.

The top of the panel reports connection and microphone status separately. If
disconnected while the microphone remains on, choose **Turn off microphone**
or sign out of Chatter. See the [user guide](USER-GUIDE.md).

If MeshRelay releases the channel while PTT is held, Chatter stops capture and
clears the transmitting indicator. A floor grant alone does not establish that
voice reached the server. If this repeats, an administrator should check the
gateway-to-MeshRelay connection and server logs. Account voice uses Opus when
the browser can encode it; on other browsers it falls back to larger PCM
packets, which can be affected by a size-limited network path.

Some MeshRelay password sign-ins provide only a temporary session, rather than
a saved device credential. If that session disconnects, Chatter stops the
microphone and asks the user to sign in again. Guests and saved-device sessions
can retry automatically when the browser is active and connectivity returns.

## Update stopped or recovery is offered

The updater only handles its own recognized guided installation. It stops if
the managed Compose file, network, data volume, or running container does not
match its records, or if another running container shares the volume. Inspect
the reported mismatch before changing anything. The same-version message is a
metadata check, not a repair or health check.

If an update was interrupted or automatic recovery failed, rerun the same
installer and follow the `RESTORE` prompt. It starts the previous gateway with
its point-in-time volume and retains the replacement volume for inspection.
There is no guided undo button for an update that already completed. Do not
remove either volume or the recovery snapshot while diagnosing a failure.

## MeshRelay self-enrollment or Authentik redirects fail

Organization sign-in is hidden in this Chatter beta. If MeshRelay's separate
`/enroll` page fails when redirecting to an identity provider, check the browser
console and the page's Content Security Policy (CSP). For example, a
`form-action 'self'` policy can block a form submission that redirects to a
different identity-provider origin. This has been observed with MeshRelay
4.20.0 and 4.22.0; other versions and configurations may behave differently.

Compare the page response's CSP and the first redirect's destination when
diagnosing your setup, and consult the installed MeshRelay version's
[self-enrollment documentation](https://github.com/RyanR3/MeshRelayServer/blob/v4.22.0/docs/SELF_ENROLL.md).
Redact the redirect query, state, cookies, and one-time codes. Chatter's
account and guest paths do not require patching MeshRelay's enrollment page.

## Repeated service-worker or location messages

- **`No Service Worker available`:** This message can come from a dedicated
  worker where `navigator.serviceWorker` is unavailable. A repeated message
  alone does not establish that Chatter audio has failed. Record the affected
  feature, worker context, and CloudTAK version before changing settings.
- **Location error `2` / position unavailable:** This reports that the device's
  location provider could not provide a position. Check device and browser
  location settings and whether other location-aware pages work.

## Ask for help

Include the Chatter gateway and plugin versions, CloudTAK server and app
versions, MeshRelayServer version, device/OS, what you expected, the exact
redacted error, and which of the checks above passed. Include the two-way test
result if audio is involved. Report vulnerabilities privately using
[SECURITY.md](SECURITY.md).
