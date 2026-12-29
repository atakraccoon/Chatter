# Chatter administrator guide

Use this guide after the gateway and runtime plugin are installed. Chatter
settings belong to the gateway and apply to everyone using it. You do not need
to change MeshRelayServer or rebuild CloudTAK to configure them.

> **dev.8 fresh-install issue:** The first settings save can fail with an
> enrollment-URL message even though that option is hidden. See
> [Troubleshooting](TROUBLESHOOTING.md#administrator-settings-will-not-save-on-a-fresh-dev8-gateway).
> The dev.9 candidate includes a fix. Keep your gateway data when updating.

## Open the settings

1. Sign in to CloudTAK as a **system administrator**, enable Chatter under
   **Settings → Plugins** if needed, and open **Chatter** from the main menu.
2. Expand **Administrator settings** near the bottom of the Chatter panel.
   This section is available only to CloudTAK system administrators.
3. Enter the settings below and select **Save Chatter settings**. Wait for
   the saved confirmation. If the panel is missing or saving fails, see
   [Troubleshooting](TROUBLESHOOTING.md).

## MeshRelay connection

| Setting | What to enter | What users see |
| --- | --- | --- |
| **MeshRelay host** | A host name that the **gateway container** can resolve and reach, such as `relay.example.org`. Enter only the host: no `https://`, port, or path. | Account users connect to this server. `127.0.0.1` inside a normal container means that container, not the VM host. |
| **UDP port** | MeshRelay's voice port, from 1 to 65535. The default shown by Chatter is `5000`; use your server's actual port. | Account voice uses this UDP destination from the gateway. |
| **Server fingerprint** | The MeshRelay voice-server identity fingerprint: 64 hexadecimal characters. Verify it with the MeshRelay administrator through a trusted channel. Spaces are removed, but do not include colons. | Chatter uses it to check the server identity before an account connection. This is not the HTTPS website certificate fingerprint. |

For account sign-in, the gateway must be able to reach the chosen host and UDP
port. Guest events instead use the HTTPS host in each invitation URL. A gateway
health check alone does not test either connection. If the host, port, or
fingerprint changes, saved MeshRelay devices may need to sign in again.

The exact location of the voice fingerprint in MeshRelay can differ by version.
Ask the MeshRelay administrator for the **server key fingerprint** and verify
it independently; do not share or copy the server's private key.

## Callsign source

- **CloudTAK callsign** uses the user's CloudTAK callsign for voice. Users
  must set a valid callsign in CloudTAK if they do not already have one.
- **Ask the user** adds a name field in Chatter. **Callsign label** changes the
  wording of that field, for example from “Callsign” to “Radio name.” The
  label is limited to 48 characters. The user's entry is stored on their
  browser or app device and must satisfy MeshRelay's callsign rules.

These options select the name sent to MeshRelay. They do not create a CloudTAK
account or bypass CloudTAK sign-in.

## Choose sign-in options

### MeshRelay username and password

Check **MeshRelay username and password** and configure the host, UDP port,
and fingerprint above. A user then opens **MeshRelay account sign-in** in
Chatter and enters their MeshRelay agency, username, and password. The account
must be permitted to use the intended MeshRelay channels.

### Guest events

1. In MeshRelay, create a guest event with a **web/browser guest link**. Copy
   the complete HTTPS invitation link, including the part after `#`. The
   [MeshRelay web guest guide](https://github.com/RyanR3/MeshRelayServer/blob/v4.22.0/docs/WEB_GUESTS.md)
   describes this feature for MeshRelayServer v4.22.0; check your installed
   version's documentation for its exact controls.
2. In Chatter's administrator settings, check **Guest events**, select
   **Add guest event**, and enter a **Display name** and **Guest invite URL**.
   The URL must have the form `https://relay.example.org/guest#…` with the
   actual invitation token; a dashboard URL or app QR is not the web link.
3. Add up to 20 events, then select **Save Chatter settings**. At least one
   valid event must be present for guest sign-in to be available.

Users see the display names in **Join a guest event**. They still sign in to
CloudTAK first; they do not need a MeshRelay account for that event. The
invitation URL is a sensitive bearer link. Avoid posting it, and treat gateway
data and backups containing it as private. MeshRelay controls each event's
expiry, permitted channels, and guest permissions.

### Organization sign-in

The dev.8 and dev.9 runtime UI does not offer Authentik or other organization sign-in to
administrators or users. Existing gateway code and saved settings are retained;
hiding the controls is not a backend authorization boundary. Continue to apply
your CloudTAK and MeshRelay access controls.

## Check the result

Ask a non-admin CloudTAK user to open Chatter or use **Reload connection
options**. They should see the enabled account and/or guest-event choices,
but not the administrator section. Test the permitted channels and two-way
audio as described in the [installation guide](INSTALL.md#5-check-two-way-voice)
and [user guide](USER-GUIDE.md). A saved settings message confirms only that
configuration was stored; it does not test the MeshRelay connection.
