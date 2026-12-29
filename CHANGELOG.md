# Changelog

## Unreleased: 0.3.0-dev.7

- Prepare a runtime plugin candidate for CloudTAK 14.10.0 and its stock mobile apps.
- Hide organization sign-in and its administrator controls in the runtime UI;
  preserve existing backend functionality and saved configuration for future work.
- Recheck the CloudTAK session periodically during connected voice sessions;
  reject a session when CloudTAK reports the token invalid or the identity changes.
  A rejected session stops automatic reconnection and closes microphone access.
- Package the matching runtime archive with the guided gateway installer and
  include license notices and runtime source inputs.
- Document installation, troubleshooting, privacy and beta limitations.

This candidate has local automated test coverage but has not yet been verified
end-to-end on a fresh installation and both stock mobile apps. It is not a final
public beta release. An unavailable CloudTAK API is retried, so disconnect is
not guaranteed until CloudTAK responds that the session is invalid.

## Earlier development builds

The earlier build-time plugin and runtime dev.1–dev.5 prototypes implemented
MeshRelay account and guest voice, PTT, channels, administrator configuration,
audio controls and mobile UI testing. Those builds were development artifacts,
not published stable releases.
