> **Historical development document:** This file describes an older build or
> prototype and may include obsolete versions or sign-in instructions. For
> the current runtime candidate, start with [the installation guide](../INSTALL.md).

# TAK Portal CloudTAK Marketplace preparation

This is a **draft**, not an installable Marketplace listing. The intended
deployment uses a CloudTAK runtime bundle and a Chatter gateway container.
It must not copy Chatter into the CloudTAK source tree, rebuild CloudTAK, or
change MeshRelay Server. The catalog entry remains hidden until the TAK Portal
controller can enforce those requirements.

## The current integration gap

TAK Portal's current hybrid path publishes a runtime bundle and installs the
host half over SSH. However, on a first install or host change it still runs
the legacy host installer, may copy the plugin into CloudTAK's source, rebuilds
CloudTAK, and can fall back to a compiled-in plugin if bundle publishing fails.
The host checkout uses the catalog `ref`, while bundle lookup selects a GitHub
release. Those two references are not necessarily the same commit. Therefore
adding `bundle` to the catalog entry alone does **not** meet Chatter's install
or matching-release requirements. See TAK Portal's
[`cloudtak-marketplace.md`](https://github.com/ValleyTacticalSolutions/TAK-Portal/blob/main/docs/internal/cloudtak-marketplace.md).

The existing `compose.plugin-chatter.yml` is retained for compatibility with
the development VM and for evaluating sidecar integration. The draft entry is
not permission to modify Caddy or publish a Marketplace listing.

## Required TAK Portal changes

Before this entry is enabled, the Portal integration must:

1. Resolve an explicitly selected Chatter release to one immutable tag and
   commit. Obtain its declared bundle and gateway source or image from that
   same release. Reject a mismatch or missing artifact before host changes.
2. Publish and enable the runtime bundle through the CloudTAK plugin API;
   install only the gateway sidecar through the host installer. Never invoke
   a CloudTAK source-copy or image-rebuild fallback. If runtime publishing is
   unavailable or fails, report the failure and stop.
3. Preserve the gateway data volume and existing CloudTAK plugins. Coordinate
   update and rollback so a failed bundle or gateway update cannot silently
   leave an unsupported combination running. Check gateway compatibility.
4. Show a separate, explicit approval step for a proposed Caddy or other proxy
   change. Validate and reload through the site's supported management path.
   Do not silently edit a proxy, firewall, or other installed service.
5. Record installed release and gateway health; offer actionable failures and
   uninstall the gateway without deleting its data volume by default.

For beta releases, confirm TAK Portal's release selector policy: its current
`lookupReleaseBundle` excludes GitHub releases marked as prereleases. A test
release or Portal change will be needed; do not present this draft as live.

## Expected deployment on an InfraTAK host

1. TAK Portal installs the gateway and CloudTAK runtime bundle from the same
   verified release using the strict path above.
2. The administrator explicitly reviews and approves the `/chatter/*` proxy
   route, if it is not already configured.
3. A CloudTAK system administrator opens Chatter → Administrator settings and
   configures MeshRelay host, port, fingerprint, sign-in methods and callsign
   policy. Those settings are stored in the gateway volume.
4. Users enable the runtime plugin in CloudTAK and sign in to MeshRelay.

The gateway can use CloudTAK's internal Docker API address while MeshRelay runs
on the same host. `127.0.0.1` inside the gateway container is the container
itself; the MeshRelay host address must be reachable **from the container**.
The correct address depends on the installation and must be checked.

Organization enrollment uses the standard MeshRelay `/enroll` page and a
one-time code. No Chatter-specific MeshRelay modification is required for the
new runtime flow, but actual compatibility with each stock MeshRelay version
and OIDC setup still needs live testing.
