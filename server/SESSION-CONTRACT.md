# MeshRelay regular-client sign-in and browser transport

This is the contract for Chatter's separate MeshRelay phone-account login. The gateway under `gateway/` accepts a browser sign-in, verifies the MeshRelay MRS1 proof, maintains the encrypted UDP session, joins agency channel 1, sends heartbeats, forwards channel names, and changes to a listed agency channel when asked by the panel. It does not trust CloudTAK login, dashboard SSO, or guest-event identity as MeshRelay voice authorization. Audio and PTT are not implemented yet.

## Authentication facts

- A MeshRelay phone login is scoped by **agency + username** and a credential. The v4.20 regular client protocol supports password sign-in, device-key sign-in, and one-time QR sign-in.
- The secure MRS1 client protocol uses UDP port 5000. It verifies the MeshRelay server identity and proves the user's credential without sending the raw password in the protocol handshake.
- MeshRelay's `/ws/guest` browser flow is a separate event-scoped guest protocol. It is not an authenticated username/password endpoint.
- The directory sync creates MeshRelay phone accounts without passwords. Password changes are refused while an account is directory-managed. A password-login pilot needs a locally managed MeshRelay phone account with a password, unless the account model changes.

## Sign-in flow

1. The Voice panel asks for MeshRelay agency, username, and password. The MeshRelay server address is the configured deployment endpoint.
2. The browser connects to same-origin `/chatter/ws` over WSS and sends one login message. The password is cleared from Vue state after the send and is never written to browser storage or application logs.
3. The gateway checks the exact `Origin`, validates the configured pinned MeshRelay server identity, and performs MRS1 password sign-in over UDP.
4. The gateway returns a verified result and maintains the UDP session for the lifetime of the browser WebSocket. It sends JOIN for wire channel 0, sends heartbeats every 10 seconds, and closes the session on browser disconnect. It does not issue a reusable bearer token.
5. The gateway sends agency channel names to the panel. Channel switching sends a new MeshRelay JOIN using a channel id from that list; the panel waits for MeshRelay's channel-name response before updating the joined-channel state. Audio must preserve MeshRelay's channel and floor authorization.

## Browser transport decision

The v4.20 server documentation describes MRS1 on UDP for regular clients and `/ws/guest` for guest browsers. It does not document authenticated regular-client sign-in over WebSocket. A web browser cannot open a raw UDP socket, so the browser cannot directly implement the documented phone transport.

The project selected a **voice gateway** to avoid changing MeshRelayServer. The implemented first slice handles the regular MRS1 login proof only. It accepts the configured CloudTAK origin over WSS, requires a pinned MeshRelay server key, and sends no guest-event code or dashboard credential.

The next gateway slice must implement audio and floor messages. MeshRelay account permissions and floor control must remain authoritative. The tested `/ws/guest` endpoint does not satisfy this contract.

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
