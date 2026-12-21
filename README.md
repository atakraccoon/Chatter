# CloudTAK Chatter

Chatter is a build-time CloudTAK plugin plus a separate authentication gateway for MeshRelay push-to-talk. Its CloudTAK plugin entry is at the repository root as required by CloudTAK's plugin discovery (`app/plugins/<plugin>/index.ts`).

## MVP status

The current slice provides a CloudTAK menu route, regular MeshRelay account sign-in, an optional account-owned callsign, channel switching, microphone selection, incoming audio playback, and hold-to-talk. The gateway authenticates with MeshRelayServer v4.20's MRS1 UDP protocol, keeps the encrypted session open, obtains the talk floor before sending PCM audio, and relays received PCM or Opus packets to the browser.

Enable the microphone from the signed-in Chatter panel. The browser prompts for microphone access; speaker playback uses the browser's normal audio output and does not need a separate speaker permission. Chatter keeps the mic stream open during the connected session. It releases PTT on tab hide or focus loss to prevent a stuck transmission. Hidden-page and lock-screen audio depend on browser and device power rules and are not guaranteed; keep Chatter in the foreground for dependable PTT. Outgoing PCM and the AudioWorklet path provide a common baseline, while incoming Opus decoding depends on WebCodecs support in the browser.

The callsign can be customized independently of the login username when MeshRelay permits that account to claim it. Leaving the field blank uses the username. MeshRelay remains authoritative and rejects a callsign owned by another account.

MeshRelay's guest browser page is not the chosen login flow. Directory-synced TAK Portal phone accounts also do not have a password, so a password-based pilot needs a locally managed MeshRelay phone account unless the provisioning design changes.

## Files

- `index.ts`: CloudTAK plugin entry, menu and route lifecycle.
- `lib/VoicePanel.vue`: Chatter sign-in, callsign, channel, mic, and PTT controls.
- `lib/ptt-audio.ts` and `public/chatter/ptt-audio-worklet.js`: browser audio capture, resampling, playback, and optional Opus decode.
- `gateway/`: MRS1 WebSocket and encrypted UDP session gateway with deployment notes.
- `VM-DEPLOY.md`: exact deployment and repeat-update steps for this VM.
- `server/SESSION-CONTRACT.md`: gateway and future live-session requirements.
- `BUILD.md`: CloudTAK rebuild and private GitHub access guidance.

## Local type check

This plugin expects to be checked from a sibling CloudTAK checkout, since `@tak-ps/cloudtak` is a local file dependency:

```sh
cd cloudtak-chatter
npm install
npm run check
```

## Deploy

CloudTAK compiles plugins into the API/web image at build time. Follow [BUILD.md](BUILD.md) to add this repository to `WEB_PLUGINS` and rebuild the `api` image. The gateway is a separate service; see [gateway/README.md](gateway/README.md) for its config and reverse-proxy requirement. Pin a production build to a tag or commit instead of relying on the repository's moving default branch.

CloudTAK references:

- [Building CloudTAK Plugins](https://docs.cloudtak.io/plugin/)
- [CloudTAK Deploy: Building with plugins](https://docs.cloudtak.io/deploy/)

MeshRelay references:

- [v4.20 secure client protocol](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/SECURE_PROTOCOL.md)
- [v4.20 web guest flow](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/WEB_GUESTS.md)
- [v4.20 credentials](https://github.com/RyanR3/MeshRelayServer/blob/v4.20.0/docs/CREDENTIALS.md)
