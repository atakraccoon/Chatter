# How Chatter fits together

Chatter connects CloudTAK users to MeshRelay voice through two components:
a runtime plugin uploaded to CloudTAK and a separate gateway. The gateway
checks CloudTAK sessions, stores administrator settings, and connects to
MeshRelay for account or guest-event voice. MeshRelay controls its own
accounts, events, channels, and talk permissions.

Users still need a CloudTAK login, including when they join a MeshRelay guest
event. Organization/Authentik sign-in is hidden in this beta; its backend
routes and saved settings remain in place. Hiding the UI does not disable
those routes. For connection and privacy details, see the
[session contract](server/SESSION-CONTRACT.md).

Chatter is a beta. Mobile audio, fresh installation, and update behavior are
still being tested. Screen-off listening and Bluetooth hardware PTT have not
been established for the stock CloudTAK apps.

Start with the [README](README.md) or [installation guide](INSTALL.md).
