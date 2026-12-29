#!/usr/bin/env bash

set -Eeuo pipefail

usage() {
    cat <<'USAGE'
Usage:
  install-cloudtak-gateway.sh [--cloudtak-dir PATH] [options]

Options:
  --from-source PATH      Build the gateway from a Chatter source folder instead
                         of extracting it from the CloudTAK API image.
  --configure-caddy       Add the Chatter route to a supported systemd Caddy site.
                         The script shows the exact file and asks before writing it.
  --caddy-site HOST       CloudTAK hostname whose Caddy site imports
                         /etc/caddy/sites.d/HOST/*.caddy. Requires --configure-caddy.
  --replace-caddy-route   Allow replacing an existing 10-chatter.caddy file after
                         showing its contents and making a timestamped backup.
  --help                  Show this message.

The installer first uses the gateway source beside this script. If it cannot
find that source, it falls back to the older build-time plugin inside the
running CloudTAK API container. --from-source overrides both. The default
CloudTAK path is /home/takwerx/CloudTAK when that directory exists. The gateway
runs as a loopback-only Compose project and reuses the Chatter data volume.

Caddy is left unchanged unless --configure-caddy is supplied and the operator
confirms the displayed route. Containerized Caddy and non-standard Caddy layouts
are not modified; add the printed route through the site's supported mechanism.
USAGE
}

cloudtak_dir=''
source_dir=''
configure_caddy=false
replace_caddy_route=false
caddy_site=''

while (($#)); do
    case "$1" in
        --cloudtak-dir)
            [[ $# -ge 2 ]] || { echo 'Missing value for --cloudtak-dir.' >&2; exit 2; }
            cloudtak_dir=$2
            shift 2
            ;;
        --from-source)
            [[ $# -ge 2 && -n "$2" ]] || { echo 'Missing value for --from-source.' >&2; exit 2; }
            source_dir=$(cd "$2" && pwd)
            shift 2
            ;;
        --configure-caddy)
            configure_caddy=true
            shift
            ;;
        --replace-caddy-route)
            replace_caddy_route=true
            shift
            ;;
        --caddy-site)
            [[ $# -ge 2 ]] || { echo 'Missing value for --caddy-site.' >&2; exit 2; }
            caddy_site=$2
            shift 2
            ;;
        --help|-h)
            usage
            exit 0
            ;;
        *)
            printf 'Unknown option: %s\n\n' "$1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

if [[ -z "$cloudtak_dir" && -d /home/takwerx/CloudTAK ]]; then
    cloudtak_dir='/home/takwerx/CloudTAK'
fi
if [[ -z "$cloudtak_dir" ]]; then
    echo 'Set --cloudtak-dir to the directory containing the running CloudTAK Compose project.' >&2
    exit 2
fi

if [[ -z "$source_dir" ]]; then
    script_source=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
    if [[ -f "$script_source/gateway/server.mjs" && -f "$script_source/runtime/package.json" ]]; then
        source_dir=$script_source
    fi
fi

if [[ "$configure_caddy" == true && -z "$caddy_site" ]]; then
    echo '--configure-caddy requires --caddy-site HOST.' >&2
    exit 2
fi

if [[ "$configure_caddy" != true && -n "$caddy_site" ]]; then
    echo '--caddy-site requires --configure-caddy.' >&2
    exit 2
fi

if [[ "$replace_caddy_route" == true && "$configure_caddy" != true ]]; then
    echo '--replace-caddy-route requires --configure-caddy.' >&2
    exit 2
fi

if [[ -n "$caddy_site" && ! "$caddy_site" =~ ^[A-Za-z0-9.-]+$ ]]; then
    echo 'The Caddy site must be a hostname containing only letters, digits, dots, and hyphens.' >&2
    exit 2
fi

cloudtak_dir=$(cd "$cloudtak_dir" && pwd)
[[ -f "$cloudtak_dir/docker-compose.yml" || -f "$cloudtak_dir/compose.yml" || -f "$cloudtak_dir/compose.yaml" ]] || {
    printf 'No CloudTAK Compose file found in %s.\n' "$cloudtak_dir" >&2
    exit 1
}

if ! command -v docker >/dev/null 2>&1; then
    echo 'Docker is required. Run this installer on the CloudTAK VM.' >&2
    exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
    echo 'Python 3 is required to inspect the CloudTAK Docker network.' >&2
    exit 1
fi

if ! command -v curl >/dev/null 2>&1; then
    echo 'curl is required for the local gateway health check.' >&2
    exit 1
fi

cd "$cloudtak_dir"

api_container=$(docker compose ps -q api)
if [[ -z "$api_container" ]]; then
    echo 'The CloudTAK API container is not running. Build and start the API before installing the gateway.' >&2
    exit 1
fi

plugin_gateway_path='/home/etl/app/plugins/Chatter/gateway'
plugin_worklet_path='/home/etl/app/plugins/Chatter/public/chatter/ptt-audio-worklet.js'
if [[ -z "$source_dir" ]] && ! docker exec "$api_container" test -f "$plugin_gateway_path/server.mjs"; then
    cat >&2 <<'ERROR'
The running CloudTAK API image does not contain the Chatter gateway files.
Check WEB_PLUGINS in CloudTAK's .env, rebuild the API image, and start it before
running this installer. Chatter's build-time plugin URL must resolve to the same
repository and revision you intend to deploy.
ERROR
    exit 1
fi

network_json=$(docker inspect "$api_container" | python3 -c '
import json, sys
containers = json.load(sys.stdin)
print(json.dumps(containers[0]["NetworkSettings"]["Networks"]))
')
cloudtak_network=$(printf '%s' "$network_json" | python3 -c '
import json, sys
networks = json.load(sys.stdin)
for name, data in networks.items():
    if "api" in (data.get("Aliases") or []):
        print(name)
        raise SystemExit(0)
raise SystemExit("Could not find a Docker network with the CloudTAK API alias `api`.")
') || {
    echo 'Could not identify the CloudTAK private Docker network. No files were changed.' >&2
    exit 1
}

install_root='/var/lib/cloudtak-chatter'
build_context="$install_root/build-context"
compose_file="$install_root/compose.yml"
if [[ -L "$install_root" || -L "$build_context" || -L "$compose_file" ]]; then
    echo 'Refusing to write through a symlink in the Chatter install directory.' >&2
    exit 1
fi
if [[ ! -d "$install_root" ]]; then install -d -m 0750 "$install_root"; fi

while IFS= read -r volume_container; do
    [[ -n "$volume_container" ]] || continue
    volume_project=$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$volume_container")
    volume_service=$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.service" }}' "$volume_container")
    if [[ "$volume_project" != 'cloudtak-chatter' || "$volume_service" != 'chatter-gateway' ]]; then
        cat >&2 <<'ERROR'
The Chatter data volume is already mounted by a running container. The installer
will not start a second gateway against live settings or cookie keys. Stop the
existing Chatter gateway through its current Compose project, then run this
installer again. The volume and its settings will remain in place.
ERROR
        exit 1
    fi
done < <(docker ps --filter 'volume=chatter-gateway_chatter_gateway_data' --format '{{.ID}}')

temporary_context=$(mktemp -d "$install_root/build-context.XXXXXX")
cleanup() {
    if [[ -n "${temporary_context:-}" && -d "$temporary_context" ]]; then
        rm -rf "$temporary_context"
    fi
}
trap cleanup EXIT

mkdir -p "$temporary_context/gateway" "$temporary_context/public/chatter"
gateway_files=(Dockerfile package.json package-lock.json mrs1.mjs server.mjs request-origin.mjs enroll-complete.js)
if [[ -n "$source_dir" ]]; then
    gateway_files+=(mobile-enrollment.mjs session-monitor.mjs)
    for file in "${gateway_files[@]}"; do
        install -m 0644 "$source_dir/gateway/$file" "$temporary_context/gateway/$file"
    done
    install -m 0644 "$source_dir/public/chatter/ptt-audio-worklet.js" "$temporary_context/public/chatter/ptt-audio-worklet.js"
else
    if docker exec "$api_container" test -f "$plugin_gateway_path/mobile-enrollment.mjs"; then
        gateway_files+=(mobile-enrollment.mjs)
    fi
    if docker exec "$api_container" test -f "$plugin_gateway_path/session-monitor.mjs"; then
        gateway_files+=(session-monitor.mjs)
    fi
    for file in "${gateway_files[@]}"; do
        docker cp "$api_container:$plugin_gateway_path/$file" "$temporary_context/gateway/$file"
    done
    docker cp "$api_container:$plugin_worklet_path" "$temporary_context/public/chatter/ptt-audio-worklet.js"
fi

if [[ -e "$build_context" ]]; then
    context_backup="$build_context.before-chatter-$(date +%Y%m%d-%H%M%S).$$"
    mv "$build_context" "$context_backup"
    printf 'Previous gateway build context kept at %s\n' "$context_backup"
fi
mv "$temporary_context" "$build_context"
temporary_context=''

temporary_compose="$compose_file.tmp.$$"
cat > "$temporary_compose" <<COMPOSE
services:
  chatter-gateway:
    build:
      context: $build_context
      dockerfile: gateway/Dockerfile
    restart: unless-stopped
    init: true
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      CHATTER_GATEWAY_PORT: '8080'
      CHATTER_DATA_DIR: /data
      CLOUDTAK_API_ORIGIN: http://api:5000
    volumes:
      - chatter_gateway_data:/data
    ports:
      - '127.0.0.1:8782:8080'
    networks:
      - cloudtak
    healthcheck:
      test:
        - CMD
        - node
        - -e
        - "fetch('http://127.0.0.1:8080/healthz').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

volumes:
  chatter_gateway_data:
    name: chatter-gateway_chatter_gateway_data

networks:
  cloudtak:
    external: true
    name: '$cloudtak_network'
COMPOSE

chmod 0640 "$temporary_compose"
if [[ -e "$compose_file" ]]; then
    compose_backup="$compose_file.before-chatter-$(date +%Y%m%d-%H%M%S).$$"
    cp -a "$compose_file" "$compose_backup"
    printf 'Previous gateway Compose file kept at %s\n' "$compose_backup"
fi
mv -f "$temporary_compose" "$compose_file"

echo 'Validating the generated Chatter gateway Compose project…'
docker compose --project-name cloudtak-chatter --file "$compose_file" config --quiet

echo 'Building and starting the Chatter gateway on 127.0.0.1:8782…'
docker compose --project-name cloudtak-chatter --file "$compose_file" up -d --build

healthy=false
for _ in {1..30}; do
    if curl --silent --show-error --fail --max-time 3 http://127.0.0.1:8782/healthz >/dev/null; then
        healthy=true
        break
    fi
    sleep 2
done

if [[ "$healthy" != true ]]; then
    echo 'The Chatter gateway did not pass its local health check. Inspect it with:' >&2
    printf '  docker compose --project-name cloudtak-chatter --file %q logs --tail=100\n' "$compose_file" >&2
    exit 1
fi

echo 'Chatter gateway is healthy at http://127.0.0.1:8782/healthz.'
echo 'No Caddy configuration has been changed.'

caddy_snippet=$(cat <<'CADDY'
@chatter path /chatter /chatter/*
reverse_proxy @chatter 127.0.0.1:8782
CADDY
)

if [[ "$configure_caddy" != true ]]; then
    cat <<EOF

For systemd Caddy, review this route and rerun with
--configure-caddy --caddy-site YOUR_CLOUDTAK_HOST if you want the installer to
add it to that site's existing import. Otherwise add the route through your
Caddy or TAK Portal configuration process:

$caddy_snippet
EOF
    exit 0
fi

caddyfile='/etc/caddy/Caddyfile'
caddy_site_dir="/etc/caddy/sites.d/$caddy_site"
caddy_snippet_path="$caddy_site_dir/10-chatter.caddy"
expected_import="import $caddy_site_dir/*.caddy"

if ! command -v caddy >/dev/null 2>&1 || ! command -v systemctl >/dev/null 2>&1 \
    || [[ ! -f "$caddyfile" ]] || ! systemctl is-active --quiet caddy; then
    cat >&2 <<EOF
This installer only configures an active systemd Caddy installation at $caddyfile.
It did not change Caddy. Add this route through the owner-approved configuration
process for your Caddy deployment:

$caddy_snippet
EOF
    exit 1
fi

if ! grep -Fq "$expected_import" "$caddyfile"; then
    printf 'Caddy does not import the expected site directory: %s\n' "$expected_import" >&2
    echo 'No Caddy files were changed. Inspect your Caddyfile and use its supported site configuration.' >&2
    exit 1
fi

snippet_exists=false
if [[ -e "$caddy_snippet_path" ]]; then
    if [[ "$replace_caddy_route" != true ]]; then
        printf 'Refusing to overwrite existing Caddy file: %s\n' "$caddy_snippet_path" >&2
        echo 'No Caddy files were changed. If it is the Chatter route you intend to replace, rerun with --replace-caddy-route.' >&2
        exit 1
    fi
    snippet_exists=true
elif grep -R -Fq '127.0.0.1:8782' "$caddy_site_dir" 2>/dev/null; then
    echo 'A route to 127.0.0.1:8782 already exists in this Caddy site. No file was changed.' >&2
    exit 1
fi

if [[ "$snippet_exists" == true ]]; then
    cat <<EOF

The gateway is healthy. This existing file will be replaced:
  $caddy_snippet_path

$caddy_snippet

The installer will validate the complete Caddy configuration and reload Caddy.
If validation fails, it will restore the previous file. Confirm by typing exactly:
replace route
EOF
    printf '\nExisting file contents at %s:\n' "$caddy_snippet_path"
    cat "$caddy_snippet_path"
    printf '\nA timestamped backup will be kept beside the existing file.\n'
else
    cat <<EOF

The gateway is healthy. The following new file will be added:
  $caddy_snippet_path

$caddy_snippet

The installer will validate the complete Caddy configuration and reload Caddy.
If validation fails, it will remove only this new file. Confirm by typing exactly:
add route
EOF
fi

if ! read -r confirmation; then
    echo 'No confirmation was provided. Caddy was left unchanged.'
    exit 0
fi
if [[ "$snippet_exists" == true && "$confirmation" != 'replace route' ]]; then
    echo 'Caddy was left unchanged.'
    exit 0
fi
if [[ "$snippet_exists" != true && "$confirmation" != 'add route' ]]; then
    echo 'Caddy was left unchanged.'
    exit 0
fi

if [[ ! -d "$caddy_site_dir" ]]; then install -d -m 0755 "$caddy_site_dir"; fi
backup_path=''
if [[ "$snippet_exists" == true ]]; then
    backup_path="$caddy_snippet_path.before-chatter-$(date +%Y%m%d-%H%M%S).$$"
    cp -a "$caddy_snippet_path" "$backup_path"
fi
temporary_snippet=$(mktemp "$caddy_site_dir/.10-chatter.caddy.XXXXXX")
printf '%s\n' "$caddy_snippet" > "$temporary_snippet"
chmod 0644 "$temporary_snippet"
if [[ "$snippet_exists" == true ]]; then
    if ! mv -f "$temporary_snippet" "$caddy_snippet_path"; then
        rm -f "$temporary_snippet"
        echo 'Could not replace the Chatter Caddy include. Caddy was not reloaded.' >&2
        exit 1
    fi
else
    if ! ln "$temporary_snippet" "$caddy_snippet_path"; then
        rm -f "$temporary_snippet"
        echo 'Could not create the Chatter Caddy include. Caddy was not reloaded.' >&2
        exit 1
    fi
    rm -f "$temporary_snippet"
fi

if ! caddy validate --config "$caddyfile"; then
    rm -f "$caddy_snippet_path"
    if [[ -n "$backup_path" ]]; then cp -a "$backup_path" "$caddy_snippet_path"; fi
    echo 'Caddy validation failed. The new route was removed or the previous file restored; Caddy was not reloaded.' >&2
    exit 1
fi

if ! systemctl reload caddy; then
    rm -f "$caddy_snippet_path"
    if [[ -n "$backup_path" ]]; then cp -a "$backup_path" "$caddy_snippet_path"; fi
    caddy validate --config "$caddyfile" >/dev/null 2>&1 || true
    systemctl reload caddy >/dev/null 2>&1 || true
    echo 'Caddy reload failed. The new route was removed or the previous file restored.' >&2
    exit 1
fi

printf 'Caddy now routes /chatter to the Chatter gateway for %s.\n' "$caddy_site"
if [[ -n "$backup_path" ]]; then printf 'Previous route backup: %s\n' "$backup_path"; fi
printf 'Check: curl --fail https://%s/chatter/healthz\n' "$caddy_site"
