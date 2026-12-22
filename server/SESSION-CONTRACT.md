# Chatter MeshRelay sign-in and browser transport

The plugin uses MeshRelay's existing OIDC-backed self-enrollment page to establish the user's MeshRelay identity. Authentik authenticates the person; MeshRelay resolves the verified OIDC `sub` to its directory-synced phone account and issues the one-time enrollment code. The code is not an Authentik token and is accepted only by MeshRelay's MRS1 protocol.

## Sign-in flow

1. Chatter opens the configured MeshRelay `/enroll` page in a popup. MeshRelay redirects the user to its configured OIDC provider. Chatter never asks for or receives the Authentik username or password.
2. After MeshRelay matches the OIDC subject to a directory-synced account, the user requests the one-time phone code and presses **Continue to Chatter**. The MeshRelay handoff sends agency, username, and the short-lived code to a same-origin CloudTAK callback in the URL fragment.
3. The callback removes the fragment from browser history and POSTs the code to the Chatter gateway. The gateway verifies the pinned MeshRelay identity and performs MRS1 authentication. MeshRelay consumes the one-time code and returns a new device key.
4. The gateway encrypts the device key, agency, and username into a 30-day `HttpOnly`, `Secure`, `SameSite=Strict` cookie. No key is exposed to plugin JavaScript or local storage. Chatter then connects over same-origin WSS; the gateway reads the cookie and opens a regular MRS1 UDP session.
5. MeshRelay enforces the account's active state, channel permissions, and floor rules. The gateway joins wire channel 0, sends heartbeats, returns the authorized agency channels, and accepts channel changes only from that list.
6. The browser reads `tak_callsign` from CloudTAK Settings → Callsign & Device Preferences and sends it when connecting. If the user changes the profile callsign, Chatter closes and reconnects the MeshRelay voice session with the new value, then restores the previously selected channel. MeshRelay validates callsign ownership. If no CloudTAK callsign is available, the MeshRelay username is used.
7. Sign-out clears the encrypted cookie. The user can connect with the saved device from the same browser for up to 30 days, until sign-out, cookie-key rotation, or MeshRelay revocation.

## Trust and deployment boundaries

- MeshRelay's self-enrollment page must be enabled and its OIDC provider must be working. MeshRelay must directory-sync or explicitly link each OIDC `sub` to the intended phone account. Account matching must use the verified subject, never email or display name.
- MeshRelay v4.20 needs the small handoff patch in `meshrelay/` so its code page can send a user-consented one-time code to the configured CloudTAK HTTPS origin.
- The gateway requires an exact allowed CloudTAK origin, a pinned MeshRelay server fingerprint, and an encryption key for the browser cookie.
- The credential cookie is scoped to the CloudTAK browser origin. On shared machines, use **Sign out** before another CloudTAK user uses Chatter. CloudTAK account changes are not automatically bound to the MeshRelay cookie.
- The callback passes the one-time code in a URL fragment, which browsers do not send in HTTP requests. The callback removes it from history before posting it to the gateway. The code expires and can be used once.

## Browser transport and audio

Regular MeshRelay clients use MRS1 over UDP; browsers cannot open raw UDP sockets. The gateway maintains that authenticated session and proxies it over WSS. It checks the browser `Origin`, limits the handoff request, and never logs credential bodies.

Microphone permission is requested after a click. The browser uses the existing AudioWorklet capture and playback path. Chatter releases PTT on tab hide or focus loss. Background and lock-screen capture remain subject to browser and operating-system policies; web audio cannot guarantee persistent background PTT.

## Failure behavior

- Enrollment refusal is shown by MeshRelay (SSO unavailable, self-enrollment disabled, account unlinked, disabled, guest, or agency policy).
- A rejected/expired one-time code is reported by the gateway; request a new code from MeshRelay.
- A revoked device key or changed MeshRelay account identity clears the saved cookie and requires another organization sign-in.
- A temporary network failure closes the voice session; connect again with the saved device.
