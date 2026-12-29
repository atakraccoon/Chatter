# Install Chatter runtime: guided development candidate

This guide is for an Ubuntu host where InfraTAK has already installed CloudTAK,
MeshRelayServer, Docker Compose and host-managed Caddy on the same machine.
The guided installer only supports a **fresh** Chatter gateway installation.
It does not migrate an existing gateway, overwrite its data, rebuild CloudTAK,
or modify MeshRelay. This candidate has not completed the public-beta test
matrix; run it only on a test system.

## 1. Before you begin

Have a CloudTAK system administrator login, a working MeshRelay account or
prepared guest event, an SSH account with `sudo`, and the CloudTAK HTTPS host.
Confirm MeshRelay works on its own. Get the exact server identity fingerprint
from your MeshRelay administrator; it is not the website certificate
fingerprint. Back up the host according to your normal procedures.

The gateway stores settings, invitation links, and a private cookie key in a
Docker volume. Protect and back up this volume. Never post its contents. If an
older Chatter gateway or `/chatter` route already exists, stop and review the
migration path rather than deleting its volume. The guided installer stops when
it detects conflicting state or port 8782 in use.

## 2. Download and run the installer

From the release page, download the guided ZIP and its checksum from the same
release. Verify the checksum before extracting. Use the archive's actual
version in the commands below; `VERSION` is a placeholder. The release page
must exist before these instructions can be used for a public download.

On your computer, put the ZIP on the VM using your usual SSH hostname:

```sh
scp ~/Downloads/chatter-guided-VERSION.zip ubuntu@YOUR_SSH_HOST:~/
```

On the VM, compare this output with the published SHA-256 for that exact file:

```sh
cd ~
sha256sum chatter-guided-VERSION.zip
```

Stop if it differs. Extract into a new directory and run the installer. Replace
`VERSION` in both commands with the matching archive version:

```sh
CH_INSTALL_DIR="$(mktemp -d "$HOME/chatter-installer.XXXXXX")"
python3 -m zipfile -e ~/chatter-guided-VERSION.zip "$CH_INSTALL_DIR"
sudo python3 "$CH_INSTALL_DIR/chatter-guided-VERSION/install.py"
```

The installer shows the CloudTAK network, a new gateway data volume and its
proposed action. Confirm only after reviewing them. It offers to create an
InfraTAK site-specific Caddy include: review the exact route and type the
requested confirmation to apply it. Otherwise leave Caddy unchanged and have
the proxy owner add the route. The installer validates and reloads Caddy if
approved. For nonstandard Caddy or another proxy, follow [INFRATAK-CADDY.md](INFRATAK-CADDY.md)
or your proxy's documentation. No owner-approved proxy route means Chatter
cannot reach the gateway from CloudTAK.

## 3. Upload the plugin and configure Chatter

The guided ZIP also contains `chatter-mobile-VERSION.tar.gz`. Extract the ZIP
on your computer to find that archive; do **not** extract the `.tar.gz` itself.
Sign in to CloudTAK as a system administrator, open **Admin → Plugins**, upload
the matching `.tar.gz` and enable it. In each stock mobile app, connect to the
same CloudTAK server and use **Settings → Plugins** to install and enable
Chatter. Restart the app if prompted.

Open Chatter and expand **Administrator settings**. Enter the MeshRelay host
reachable **from the gateway container**, its UDP port, and the verified
server-identity fingerprint. `127.0.0.1` inside a normal container refers to the
container, not the host. Enable account sign-in and/or add guest events; guest
URLs are sensitive bearer links. Choose the callsign behavior, then save.
Organization/Authentik sign-in is not offered in this candidate.

For an existing plugin record, CloudTAK has displayed the new version while
continuing to load older code in one observed test. Back up settings and keep
the prior archive before changing it. If an update does not take effect,
remove the old plugin record, upload the new archive and re-enable it on each
affected client. Confirm the executing bundle and test; deleting the plugin
record must not be treated as a reason to delete the gateway volume.

## 4. Test

With two separate devices/accounts and callsigns on the same permitted channel:

1. Sign in to Chatter and enable microphone and speaker; grant permission.
2. Transmit from MeshRelay and confirm Chatter receives audio.
3. Hold PTT in Chatter; confirm MeshRelay receives audio and transmission stops
   on release. Switch channels and repeat both directions.
4. Repeat on the supported Android and iOS apps with each advertised sign-in
   method. Test interruptions, app backgrounding, reconnect and sign-out.

A healthy container or successful sign-in does not prove two-way audio works.
Record versions, device models, errors and results. Screen-off audio and
Bluetooth PTT remain unverified and must not be promised.

## Troubleshooting

- **Gateway or route:** check the local gateway, then the HTTPS route:

  ```sh
  curl -i --max-time 5 http://127.0.0.1:8782/healthz
  curl -i --max-time 5 https://YOUR_CLOUDTAK_HOST/chatter/healthz
  ```

  Local health failing points to the gateway; local success with HTTPS 404, 405,
  HTML or 502 points to the route, hostname or upstream. See installer output
  for the exact Docker Compose log command. Protect logs from sensitive data.
- **Audio gives a WebAssembly CSP error:** check that the current plugin bundle
  actually runs, especially after an update. Collect the redacted console error
  and version information. Do not add `unsafe-eval` as a routine fix.
- **Organization enrollment:** it is hidden in this candidate. The prior
  MeshRelay `/enroll` page could block an Authentik redirect under its CSP. A
  locally patched server made our test work; stock-server compatibility needs
  verification, and Chatter does not require a MeshRelay modification.
- **Repeated `No Service Worker available`:** observed from CloudTAK 14.10's
  dedicated worker in one test. If a feature fails, report the specific
  failure; do not change proxy security settings merely to hide the message.
