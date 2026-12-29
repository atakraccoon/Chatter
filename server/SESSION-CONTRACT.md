# Runtime sign-in and voice session contract

This describes the current development candidate. For operational steps, see
the [administrator guide](../ADMIN-GUIDE.md) and
[user guide](../USER-GUIDE.md). Actual behavior must still be tested with the
target CloudTAK, MeshRelay, browser, and mobile app versions.

## Identity and configuration

- Each Chatter user first signs in to CloudTAK. The gateway verifies their
  CloudTAK bearer token through the CloudTAK profile API before permitting
  Chatter configuration, sign-in, or a voice session.
- Only a verified CloudTAK system administrator can read or change Chatter's
  administrator configuration. Hiding controls in a plugin UI is not an
  authorization boundary.
- Gateway settings are stored under `/data` in the gateway's Docker volume.
  These include MeshRelay connection settings and guest event definitions.
  Guest event links are bearer credentials: the ordinary user configuration
  exposes event choices, not their invitation URLs. Protect the data volume
  and its backups.
- The gateway periodically rechecks the CloudTAK token during a voice session.
  It closes a session after an explicit authentication rejection or identity
  change; it retries a temporary CloudTAK API failure. Test real logout and
  token expiry on the deployment because a stateless token may remain valid
  until it expires.

## Available sign-in methods

**MeshRelay account:** An administrator enables account sign-in and configures
the MeshRelay host, UDP port, and voice server fingerprint. The user enters
their MeshRelay account credentials in Chatter. The gateway communicates with
MeshRelay on the user's behalf because a browser cannot open raw UDP sockets.
Where MeshRelay supplies a device credential, the gateway protects it for
subsequent sign-in; the browser and mobile app use different storage paths.
Gateway data and device credentials must be treated as sensitive.

**Guest event:** An administrator configures a MeshRelay web guest event. The
user chooses an available event and a display name; no MeshRelay account
password is needed. CloudTAK sign-in is still required. The gateway uses the
saved invitation to connect to MeshRelay, which controls event expiry and
channel access.

**Organization sign-in:** The UI does not offer this method in the current
beta. Backend implementation and saved settings are retained for possible
future use. Hiding it in the UI does not disable its backend endpoints; do not
treat the hidden UI as a security control.

## Audio and interruptions

Signing in and enabling the microphone are separate user actions. Chatter
releases push-to-talk when the page or app loses focus, but disconnection does
not by itself guarantee that microphone capture has stopped: reconnection may
retain it. Users can turn off the microphone or leave Chatter and should check
the microphone indicator. The browser or operating system can suspend audio
in the background. Screen-off listening and Bluetooth hardware PTT are not
established capabilities of the stock CloudTAK apps.

The gateway checks applicable request origins and the user's CloudTAK session;
those checks do not replace deployment security, rate limiting, or the
independent review and live-device tests in [DEVELOPMENT.md](../DEVELOPMENT.md).
