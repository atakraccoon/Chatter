# Connect the Chatter gateway through InfraTAK Caddy

This development guide applies to an InfraTAK host with systemd Caddy and the
Chatter gateway on the same machine. It uses InfraTAK's per-site include hook,
so the route can survive Caddyfile regeneration. Chatter does not modify Caddy
without the operator choosing to do so.

## Before you begin

- Install and start the Chatter gateway. This guide assumes it listens on
  `127.0.0.1:8782`; use the actual loopback port from your installation.
- Identify your CloudTAK hostname. This guide uses `map.example.org` as an
  example. Replace it everywhere below; do not include `https://` or a path.
- In the InfraTAK **Caddy SSL** page, confirm that hostname appears under
  **Sites with a hook**. If it does not, stop and check that the CloudTAK site
  is configured and that the installed InfraTAK version supports site includes.
- Check **Include files in use** for an existing Chatter route. Edit or keep
  the existing route rather than adding a second competing route. Back up an
  existing file before changing it.

The `/etc/caddy/sites.d/<host>/*.caddy` files are imported **inside** the
generated host's site block. The `# --- User-added blocks (do not remove) ---`
section at the end of the Caddyfile is for custom top-level vhosts or rules;
do not put this in-site route there. InfraTAK documents these hooks directly
on its Caddy SSL page.

## Add the route

On the InfraTAK server, substituting your CloudTAK hostname:

```sh
sudo install -d -m 0755 /etc/caddy/sites.d/map.example.org
sudo nano /etc/caddy/sites.d/map.example.org/10-chatter.caddy
```

Enter the following into the file. Use the host loopback port published by the
gateway if it is different from `8782`:

```caddyfile
@chatter path /chatter /chatter/*
handle @chatter {
    reverse_proxy 127.0.0.1:8782
}
```

In nano, save with **Ctrl+O**, press **Enter**, then exit with **Ctrl+X**.
Make the file readable by Caddy:

```sh
sudo chmod 0644 /etc/caddy/sites.d/map.example.org/10-chatter.caddy
```

This matches the whole Chatter path and leaves it intact. Caddy's reverse proxy
also supports the WebSocket upgrade used for voice. Do not use a path-stripping
`handle_path` for this route. Keep the gateway's host port bound to loopback;
phone and browser traffic reaches it through CloudTAK's existing HTTPS site.

This particular upstream address is for **host/systemd Caddy**. If Caddy is in
a container or on another machine, `127.0.0.1` refers to that Caddy environment,
not the gateway's host. Use an upstream reachable from that Caddy instance and
follow its operator's network and proxy configuration process.

## Apply and verify

1. Return to InfraTAK → **Caddy SSL** and use **Reload**. InfraTAK checks the
   configuration before applying it. If validation fails, correct the reported
   error before retrying.
2. In that page, check **Include files in use** for the new file. Its presence
   confirms that InfraTAK detected an include, not that voice works end to end.
3. On the server, check the gateway directly:

   ```sh
   curl -i --max-time 5 http://127.0.0.1:8782/healthz
   ```

4. Check the HTTPS route, substituting your CloudTAK hostname:

   ```sh
   curl -i --max-time 5 https://map.example.org/chatter/healthz
   ```

   Both health checks should return HTTP 200 and JSON with `"status":"ready"`.
   This means the gateway process is responding; it does not establish that
   MeshRelay accounts, audio, or network access to MeshRelay work.

5. Check the mobile route without signing in:

   ```sh
   curl -i --max-time 5 -H 'Origin: capacitor://localhost' \
     https://map.example.org/chatter/mobile/config
   ```

   Expect HTTP 401, a JSON message requesting CloudTAK sign-in, and an
   `Access-Control-Allow-Origin: capacitor://localhost` header. The request
   deliberately has no CloudTAK token. HTML, a 404, or a 502 means the route or
   gateway still needs attention.

Then upload the matching Chatter runtime bundle and configure MeshRelay in
Chatter's administrator settings. See [RUNTIME-REBUILD.md](RUNTIME-REBUILD.md)
for the development status and remaining device tests.

## Future Marketplace installation

The intended TAK Portal CloudTAK Marketplace integration should show this
route and allow the operator to explicitly approve any proxy change. It is not
yet a live Marketplace install and must not silently edit Caddy. See
[marketplace/tak-portal/README.md](marketplace/tak-portal/README.md).
