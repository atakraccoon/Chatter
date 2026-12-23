# TAK Portal Marketplace package

This directory contains the Chatter catalog entry and host Compose overlay prepared for the TAK Portal CloudTAK Marketplace.

## Marketplace behavior

The current Chatter frontend uses CloudTAK's build-time plugin API. It does not yet ship a CloudTAK runtime bundle, so its catalog entry intentionally uses TAK Portal's supported **legacy** install path. Marketplace clones one Chatter ref, copies the frontend into the CloudTAK plugin tree, builds the gateway sidecar from that same checkout, and rebuilds the CloudTAK API image once.

The gateway data volume is named `chatter-gateway_chatter_gateway_data` to preserve the settings and volume-generated cookie-encryption key already used by the existing `chatter-gateway` Compose project. If the standalone gateway had `CHATTER_DEVICE_COOKIE_KEY` set only in its ignored `gateway/.env`, Marketplace does not receive that file and saved browser devices may need to sign in again. The Marketplace gateway listens on loopback port `8782`; this lets the new service start beside the existing standalone gateway on port `8781` during migration. Once Marketplace's Caddy route is deployed, traffic moves to the Marketplace gateway.

The catalog action creates a named Caddy snippet and lets TAK Portal's **Deploy To Caddy** feature insert it into the CloudTAK site and reload Caddy. TAK Portal rewrites the upstream for host/systemd Caddy and joins containerized Caddy to the CloudTAK network. The snippet routes `/chatter` and `/chatter/*` without stripping the path, so HTTP endpoints and the WebSocket endpoint share one route.

## Central catalog submission

After the Chatter repository is public, submit `catalog-entry.json` to `ValleyTacticalSolutions/TAK-Portal` for inclusion in `catalog/cloudtak-plugins.json`. The entry currently points at `https://github.com/atakraccoon/Chatter.git` and `main`; for a public stable release, the TAK Portal maintainer can pin `ref` to a Chatter tag. Both the web plugin and gateway then install from that same ref.

This package does not edit the TAK Portal repository or activate a central Marketplace listing. That repository is maintained separately, and the linked GitHub account has read-only access to it.

## Admin setup after install

1. Install Chatter from the CloudTAK Marketplace.
2. Use **Deploy To Caddy** on the Chatter card.
3. Check `https://YOUR_CLOUDTAK_HOST/chatter/healthz` for a JSON ready response.
4. Sign in to CloudTAK as a system administrator, open Chatter's Administrator section, and save the MeshRelay host, port, fingerprint, enabled sign-in methods, Authentik enrollment URL, and guest-event links.
5. Test each enabled sign-in method with a development account and disposable guest event.

Marketplace mode derives the exact same-origin HTTPS site from Caddy's forwarded scheme and the original `Host` header. It calls the CloudTAK API over the Compose network at `http://api:5000`. Standalone Compose mode can continue using `CHATTER_ALLOWED_ORIGIN` and `CLOUDTAK_API_ORIGIN` in `gateway/.env`.

## Package checks

From the Chatter repository root:

```sh
npm run test:marketplace
node --check gateway/server.mjs
node --check gateway/request-origin.mjs
node --test gateway/test/request-origin.test.mjs
```

On a CloudTAK host with Docker Compose, inspect the generated overlay after Marketplace installation:

```sh
cd /path/to/CloudTAK
docker compose -f docker-compose.yml -f docker-compose.plugin-chatter.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.plugin-chatter.yml ps chatter-gateway
```

Then check the public proxy route:

```sh
curl --fail https://YOUR_CLOUDTAK_HOST/chatter/healthz
```

An unauthenticated request to `/chatter/config` should return `401` with a JSON message; that confirms the route reaches Chatter while correctly requiring a CloudTAK session.
