# Install Chatter runtime: guided development candidate

This guide is for an Ubuntu host where InfraTAK has already installed CloudTAK,
MeshRelayServer, Docker Compose and host-managed Caddy on the same machine.
The guided installer supports a fresh installation and updates to gateways
created by this same guided installer. It does not rebuild CloudTAK or modify
MeshRelay. This candidate has not completed the public-beta test matrix; run
it only on a test system.

## 1. Before you begin

Have a CloudTAK system administrator login, a working MeshRelay account or
prepared guest event, an SSH account with `sudo`, and the CloudTAK HTTPS host.
Confirm MeshRelay works on its own. Get the exact server identity fingerprint
from your MeshRelay administrator; it is not the website certificate
fingerprint. Back up the host according to your normal procedures.

The gateway stores settings, invitation links, and a private cookie key in a
Docker volume. Protect and back up this volume. Never post its contents. The
updater needs enough free disk space for a second copy of this data and a new
gateway image. It retains the original volume as a point-in-time rollback.
Manually installed or modified gateways and conflicting routes still require
review; the installer will not overwrite an unrecognized setup.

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

For a fresh install, the installer shows the CloudTAK network, a new gateway
data volume and its proposed action. It offers to create an InfraTAK Caddy
include; review the exact route and confirm it, or arrange the route manually.
The installer validates and reloads Caddy if approved. For nonstandard Caddy
or another proxy, follow [INFRATAK-CADDY.md](INFRATAK-CADDY.md). Without a
working route, Chatter cannot reach the gateway.

For an existing guided installation, run the **new version's same command**.
The installer checks the existing project, Compose file, network, container,
and volume before offering an update. Type `UPDATE` to confirm. It builds the
new gateway, briefly stops voice, copies and verifies the data, and starts the
replacement on the same route. It does not alter Caddy. The old data volume and
recovery snapshot are retained; both may contain credentials or invitation
links and must remain private. Review the printed volume names before removing
any backups later.

If the update fails after stopping the gateway, the installer attempts to start
the previous gateway using the original volume. If an update is interrupted or
automatic recovery fails, rerun the installer: it offers to restore the prior
gateway. Recovery uses the prior point-in-time data, and retains the replacement
volume for inspection. A custom Compose file, missing metadata, changed network,
another running container sharing the data volume, or a non-guided installation
causes the updater to stop without overwriting it.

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

For an update, back up any CloudTAK plugin settings and keep the previous
archive, then remove the old Chatter plugin record, upload the new `.tar.gz`,
and re-enable it on each affected client. In one observed test, replacing the
archive without removing the record showed the new version while loading old
code. Removing the plugin record is not a reason to delete either gateway volume.
Confirm the executing bundle and test audio after updating.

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
