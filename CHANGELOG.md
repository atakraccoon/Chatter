# Changelog

## 0.5.0

- Show the Chatter panel across the screen in a phone web browser, including landscape, instead of clipping it inside CloudTAK's desktop sidebar.
- Preserve the desktop sidebar and native CloudTAK mobile app layouts.
- Prefer smaller Opus packets for MeshRelay account transmissions when the browser supports encoding; retain PCM for other browsers.
- Stop reporting an active transmission when MeshRelay releases the floor unexpectedly.
- Stop the microphone and ask for sign-in when an interrupted account session has no saved device credential; keep automatic reconnection for saved accounts and guests.
- Exercise account audio against the stock MeshRelayServer 4.19.0 binary and a simulated size-sensitive network path.

The packet-size simulation does not establish the cause of every network's
transmission failure. See [security and compatibility notes](CODE_REVIEW.md)
for device coverage and checks still outstanding.

## 0.3.0-beta.3

- Offer a narrow MeshRelay guest WebSocket route during fresh installs and guided updates, plus a route-only repair option for existing installations.
- Explain jump-host access, where to find MeshRelay connection details and guest links, and how to troubleshoot guest WebSocket redirects.
- Keep existing gateway data and proxy rules; validate Caddy before reloading and request confirmation before adding a route.

## 0.3.0-beta.2

Initial beta of the Chatter runtime plugin and guided gateway installer.

- Connect to MeshRelay with an account or an administrator-configured guest
  event, choose a channel, and use push-to-talk from CloudTAK.
- Configure MeshRelay connection details, callsign behavior, and sign-in
  options from the Chatter administrator panel. Organization/Authentik sign-in
  is hidden in this beta.
- Install or update the gateway with the guided package and upload the matching
  runtime plugin through CloudTAK. The update path retains the previous data
  volume for recovery.
- Choose microphone and audio output where supported, and see connection and
  microphone status in the Chatter panel.
- Include installation, administration, user, troubleshooting, and printable
  quick-start guides, along with third-party notices and codec source snapshots.
- Protect account-success messages, bound sign-in resources, and update the
  gateway's `ws` dependency to 8.23.4 with upstream security fixes.

Fresh installations, updates, and two-way audio on stock iOS and Android apps
are still being tested. Screen-off listening and Bluetooth hardware PTT are
not established capabilities of the stock apps.
