# Install and update Chatter

This guide covers installation on an Ubuntu host where InfraTAK already runs
CloudTAK, MeshRelayServer, Docker Compose, and systemd Caddy. You'll use SSH
and `sudo` for the gateway, then upload the runtime plugin in CloudTAK. The
installer does not rebuild CloudTAK or modify MeshRelayServer. Chatter is not
currently available through the TAK Portal Marketplace.

For a shorter printable reference, see [Quick start (PDF)](docs/Chatter-Quick-Start.pdf).

> **Beta:** Installation, updates, and audio on stock mobile apps are still
> being tested. Use a test environment and verify both directions of audio
> before relying on Chatter for an event.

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
Choose the guided ZIP and checksum file from the same release.

Copy both files to your VM using your normal file-transfer method. For example,
replace `YOUR_SSH_HOST` with the SSH name or address you already use:

```sh
scp ~/Downloads/chatter-guided-0.3.0-beta.3.zip ~/Downloads/SHA256SUMS \
  ubuntu@YOUR_SSH_HOST:~/
```

If your server is reachable only through an SSH jump host, run these **on your
computer** instead. Replace both usernames and addresses with your own; the
addresses here are examples. The optional `-L` forwards local port 5001 to
port 5001 on the destination host if you need to reach a service there. It is
not required for the Chatter installer.

```sh
scp -J jumpuser@203.0.113.10 ~/Downloads/chatter-guided-0.3.0-beta.3.zip \
  ~/Downloads/SHA256SUMS ubuntu@10.0.0.25:~/
ssh -J jumpuser@203.0.113.10 -L 5001:127.0.0.1:5001 ubuntu@10.0.0.25
```

Your SSH keys or other authentication must allow access to both hosts. You can
omit `-L 5001:127.0.0.1:5001` when you do not need the tunnel.

On the VM, run the following. Change the version to match the file you
downloaded. The variable is used again in the next step, so keep this SSH
session open.

```sh
cd ~
CH_VERSION="0.3.0-beta.3"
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
4. If you plan to use guest events, answer `y` when offered the guest
   WebSocket route. Enter the **hostname used in the MeshRelay guest link**
   (usually the dashboard hostname), review the
   proposed `GET /ws/guest` rule, and type `ADD GUEST ROUTE` to approve it.
   This bypasses the proxy login for that endpoint only; MeshRelay must still
   validate the guest invitation. The dashboard remains protected. The
   installer checks the InfraTAK layout, validates Caddy and reloads it. If an
   existing guest rule is found, it leaves it alone for review.

The gateway data volume stores Chatter configuration, guest invitation links,
and a private cookie key. Protect and back it up. Local health means the
gateway responds; it does not prove MeshRelay sign-in or audio works.

## 4. Upload the plugin

1. On your computer, extract the guided **ZIP**. Inside its versioned folder,
   locate `chatter-mobile-VERSION.tar.gz`. Do **not** extract that file.
2. Sign in to CloudTAK as a system administrator. Under **Admin → Plugins**,
   upload the `.tar.gz` and enable the plugin.
3. On the administrator's client, open **Settings → Plugins**, enable
   Chatter, and restart if prompted. Open Chatter from the menu and follow the
   [administrator guide](ADMIN-GUIDE.md) to configure the gateway.
4. On each user's CloudTAK web or mobile client, enable Chatter under
   **Settings → Plugins** and restart if prompted.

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

## Configure guest routing without updating the gateway

To add or check the guest route on an existing installation, download and verify
the matching current guided ZIP as above, extract it, then run its installer
with `--guest-route-only`:

```sh
sudo python3 "$CH_INSTALL_DIR/chatter-guided-${CH_VERSION}/install.py" --guest-route-only
```

This option does not update the gateway, plugin, or data volume. It still asks
for the guest link's MeshRelay hostname and explicit confirmation before adding the route.
See the [Caddy guide](INFRATAK-CADDY.md#meshrelay-guest-websocket-route)
for supported layouts, security details, and manual configuration.

## Update an existing guided installation

Finish any active voice use first, back up the gateway data using your normal
procedure, and keep the previous plugin archive. Obtain the new guided ZIP and
run **that version's** installer using steps 2 and 3 above.

The installer checks the managed gateway's Compose file, network, container,
and volume. It refuses an unrecognized or modified installation and a data
volume shared with another running container. If it offers an update, type
`UPDATE`. It builds the new image first, briefly stops voice, copies and
verifies the data into a new volume, and starts the new gateway. It leaves
existing Caddy configuration unchanged during the gateway update and retains the original volume and a recovery snapshot. After an update (or when the same version is already installed), it separately offers the optional guest route and requests confirmation before adding it.

After the gateway update, back up any CloudTAK plugin settings. Under **Admin →
Plugins**, remove the old Chatter plugin record, upload the matching new
`.tar.gz`, and re-enable Chatter on each client. Removing the old record helps
avoid a CloudTAK upload issue where the displayed version changes but the old
code continues to run. Do not delete either gateway volume when removing the
plugin record.

If the update fails after stopping the old gateway, the installer attempts to
restore it. If an update is interrupted or automatic recovery fails, rerun the
same installer and follow its `RESTORE` prompt. Recovery starts the previous
gateway using its point-in-time data; the replacement volume is retained.
After a completed update, the retained volume is a backup, not an automatic
undo button. For errors or a non-guided previous install, use
[Troubleshooting](TROUBLESHOOTING.md) before making changes.
