# Install and update Chatter

This guide walks through a guided development installation on an Ubuntu host
where InfraTAK already runs CloudTAK, MeshRelayServer, Docker Compose, and
systemd Caddy. It uses SSH and `sudo`; it is not a marketplace install.
Chatter's runtime plugin is uploaded to CloudTAK. The installer adds a separate
gateway and does not rebuild CloudTAK or modify MeshRelayServer.

For a shorter printable reference, see [Quick start (PDF)](docs/Chatter-Quick-Start.pdf).

> **Testing status:** dev.8 has a confirmed fresh-install settings-save issue.
> The fix is included in dev.9 and this beta; a fresh-server test is underway.
> See [Troubleshooting](TROUBLESHOOTING.md#administrator-settings-will-not-save-on-a-fresh-dev8-gateway).

## 1. Gather what you need

- A working CloudTAK HTTPS address and a CloudTAK **system administrator**
  account. Check that you can sign in before installing Chatter.
- A working MeshRelayServer and a MeshRelay account or web guest event for
  testing. Obtain the server's voice identity fingerprint from the MeshRelay
  administrator; it is not the HTTPS certificate fingerprint.
- SSH access and `sudo` on the host. The host needs enough disk space and
  internet access to build the gateway image. Back up the host using your
  normal backup procedure.
- A computer to download the release and upload the plugin, and a second
  device or MeshRelay client to test both directions of voice.

These read-only checks can help confirm the basic host services. A nonzero
result needs attention before continuing; service names can differ on a
non-InfraTAK installation.

```sh
sudo docker info >/dev/null && echo "Docker is available"
sudo docker compose version
sudo systemctl is-active ptt-server.service
sudo systemctl is-active caddy
```

The guided install expects one running CloudTAK API container in the Docker
Compose project `cloudtak`. It selects a usable network with the `api`
alias. If your deployment is different, see [Troubleshooting](TROUBLESHOOTING.md)
before changing its Compose files.

## 2. Download and check the installer

On your computer, download **`chatter-guided-VERSION.zip`** and
**`SHA256SUMS`** from the same [GitHub release](https://github.com/atakraccoon/Chatter/releases).
For a private draft, you must be signed in to an account with access to the
repository. Public beta downloads are available from the release page.

Copy both files to your VM using your normal file-transfer method. For example,
replace `YOUR_SSH_HOST` with the SSH name or address you already use:

```sh
scp ~/Downloads/chatter-guided-0.3.0-beta.2.zip ~/Downloads/SHA256SUMS \
  ubuntu@YOUR_SSH_HOST:~/
```

On the VM, run the following. Change the version to match the file you
downloaded. The variable is used again in the next step, so keep this SSH
session open.

```sh
cd ~
CH_VERSION="0.3.0-beta.2"
CH_ZIP="chatter-guided-${CH_VERSION}.zip"
sha256sum "$CH_ZIP"
cat SHA256SUMS
```

Compare the hash printed by `sha256sum` with the hash on the line for that
exact ZIP in `SHA256SUMS`. They must match. Do not use `sha256sum -c
SHA256SUMS` unless you also downloaded every other file listed there.
A checksum checks that the files match the published checksum; it does not
verify a download if both the file and checksum have been replaced.

## 3. Run the guided installer

Still on the VM, extract the verified ZIP into a new directory and run its
installer:

```sh
CH_INSTALL_DIR="$(mktemp -d "$HOME/chatter-installer.XXXXXX")"
python3 -m zipfile -e "$CH_ZIP" "$CH_INSTALL_DIR"
sudo python3 "$CH_INSTALL_DIR/chatter-guided-${CH_VERSION}/install.py"
```

For a **fresh installation**:

1. Read the detected CloudTAK API and Docker network. The installer shows a new
   gateway directory and data volume. Enter `y` when asked to start.
2. The installer builds and starts the gateway and checks its local health.
   An unauthenticated CloudTAK API response of 401 or 403 can be expected.
3. If you want it to configure the InfraTAK Caddy route, answer `y`, enter
   the CloudTAK hostname without `https://`, and review the displayed route.
   Type `ADD ROUTE` only if it is correct. The installer validates the full
   Caddy configuration and reloads Caddy. Otherwise, follow the
   [Caddy route guide](INFRATAK-CADDY.md) or ask your proxy administrator.

The gateway data volume stores Chatter configuration, guest invitation links,
and a private cookie key. Protect and back it up. Local health means the
gateway responds; it does not prove MeshRelay sign-in or audio works.

## 4. Upload the plugin

1. On your computer, extract the guided **ZIP**. Inside its versioned folder,
   locate `chatter-mobile-VERSION.tar.gz`. Do **not** extract that file.
2. Sign in to CloudTAK as a system administrator. Under **Admin → Plugins**,
   upload the `.tar.gz` and enable the plugin.
3. On each CloudTAK web or mobile client, open **Settings → Plugins**, install
   or enable Chatter, and restart the client if prompted.
4. Open Chatter from the CloudTAK menu. Follow the
   [administrator guide](ADMIN-GUIDE.md) to configure the gateway before asking
   users to sign in. The dev.8 issue noted above may block its first save.

The ZIP and plugin must come from the same release. A CloudTAK login is still
required for each user, including people joining a MeshRelay guest event.

## 5. Check two-way voice

After the administrator settings have saved:

1. Sign in to CloudTAK and open Chatter on the first device. Sign in with an
   enabled MeshRelay account or join a configured guest event.
2. Select **Enable microphone and speaker**, grant the device permission, and
   choose the same permitted voice channel as a second MeshRelay client.
3. Transmit from the second client and confirm Chatter receives audio.
4. Hold Chatter's PTT control and confirm the second client hears it. Release
   PTT and confirm transmission stops.
5. Repeat the checks with the intended web, Android, and iOS clients, sign-in
   methods, and channels. See the [user guide](USER-GUIDE.md).

Keep CloudTAK open during the test. Screen-off listening and Bluetooth hardware
PTT are not established capabilities. Record versions and results without
publishing account information or guest invitation links.

## Update an existing guided installation

Finish any active voice use first, back up the gateway data using your normal
procedure, and keep the previous plugin archive. Obtain the new guided ZIP and
run **that version's** installer using steps 2 and 3 above.

The installer checks the managed gateway's Compose file, network, container,
and volume. It refuses an unrecognized or modified installation and a data
volume shared with another running container. If it offers an update, type
`UPDATE`. It builds the new image first, briefly stops voice, copies and
verifies the data into a new volume, and starts the new gateway. It leaves
Caddy unchanged and retains the original volume and a recovery snapshot.

After the gateway update, back up any CloudTAK plugin settings. Under **Admin →
Plugins**, remove the old Chatter plugin record, upload the matching new
`.tar.gz`, and re-enable Chatter on each client. In an observed test, uploading
over the existing record changed the displayed version while the old code still
ran. Do not delete either gateway volume when removing the plugin record.

If the update fails after stopping the old gateway, the installer attempts to
restore it. If an update is interrupted or automatic recovery fails, rerun the
same installer and follow its `RESTORE` prompt. Recovery starts the previous
gateway using its point-in-time data; the replacement volume is retained.
After a completed update, the retained volume is a backup, not an automatic
undo button. For errors or a non-guided previous install, use
[Troubleshooting](TROUBLESHOOTING.md) before making changes.
