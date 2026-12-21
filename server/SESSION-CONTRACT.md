# MeshRelay regular-client sign-in and browser transport

This is a design contract, not an installed endpoint or working client. It follows the user's chosen model: CloudTAK Chatter asks the user to sign in again with a MeshRelay phone account. It does not trust CloudTAK login, dashboard SSO, or guest-event identity as MeshRelay voice authorization.

## Authentication facts

- A MeshRelay phone login is scoped by **agency + username** and a credential. The v4.20 regular client protocol supports password sign-in, device-key sign-in, and one-time QR sign-in.
- The secure MRS1 client protocol uses UDP port 5000. It verifies the MeshRelay server identity and proves the user's credential without sending the raw password in the protocol handshake.
- MeshRelay's `/ws/guest` browser flow is a separate event-scoped guest protocol. It is not an authenticated username/password endpoint.
- The directory sync creates MeshRelay phone accounts without passwords. Password changes are refused while an account is directory-managed. A password-login pilot needs a locally managed MeshRelay phone account with a password, unless the account model changes.

## Proposed sign-in flow

1. The Voice panel asks for MeshRelay agency, username, and password. The MeshRelay server address is the configured deployment endpoint.
2. The browser connects over TLS to the selected browser-compatible voice transport. The password is used for sign-in only and is cleared from UI state after the attempt. It is never written to local storage, logs, or source.
3. The authenticated transport verifies the account through the MeshRelay regular-client authentication path and returns the allowed channels and a short-lived browser session.
4. The browser uses that session for audio, channel selection, and PTT. MeshRelayServer remains authoritative for the account, channel permissions, and talk floor.
5. On sign-out, expiry, disconnect, or account rejection, the browser session is discarded and the user must sign in again.

## Browser transport decision still required

The v4.20 server documentation describes MRS1 on UDP for regular clients and `/ws/guest` for guest browsers. It does not document authenticated regular-client sign-in over WebSocket. A web browser cannot open a raw UDP socket, so the browser cannot directly implement the documented phone transport.

Choose one implementation before wiring the login form:

- **MeshRelayServer browser-client extension:** add an authenticated browser transport to MeshRelayServer and verify the entered phone credentials with the normal account rules; or
- **Voice gateway:** accept a secure browser connection, act as a regular MRS1 client to MeshRelayServer using the submitted credentials, and relay authorized audio/control traffic.

Either path must keep MeshRelay account permissions and floor control authoritative, avoid admin credentials, and prevent credentials from being retained after sign-in. The tested `/ws/guest` endpoint does not satisfy this contract.

## Account provisioning blocker

TAK Portal directory-synced accounts currently have no password, and MeshRelay refuses to set one while the account is directory-managed. They can use a one-time QR/device key in a supported MeshRelay client, but that does not meet the requested username/password flow. For the first password-based pilot, create a locally managed MeshRelay phone account with a password, or decide to use device-key/QR authentication instead.

## Failure behavior

- `401`: invalid MeshRelay account or credential.
- `403`: account disabled, not authorized for the selected channel, or not allowed to transmit.
- `409`: channel/floor conflict; allow retry or show the current state.
- `503`: browser transport or MeshRelayServer unavailable.

These are proposed plugin/gateway responses, not existing MeshRelayServer HTTP statuses.

## Verified test path

MeshRelay's browser guest event is verified end to end for PTT. It is still useful for testing microphone capture, browser audio, and floor behavior, but its event code and typed display name must not be treated as a regular MeshRelay login.
