#!/usr/bin/env python3
"""Add the Chatter one-time enrollment handoff to a MeshRelayServer v4.20 checkout."""

from pathlib import Path


def replace_once(source: str, old: str, new: str, label: str, marker: str) -> str:
    # The original block can still be present after the first application, so
    # check the inserted marker first. Otherwise a second run adds duplicate
    # route and template entries.
    if marker in source:
        return source
    count = source.count(old)
    if count == 1:
        return source.replace(old, new, 1)
    raise SystemExit(f"{label}: expected one matching v4.20 source block; found {count}")


source_path = Path("self_enroll.go")
source = source_path.read_text()

source = replace_once(
    source,
    '\t"net/url"\n\t"path/filepath"',
    '\t"net/url"\n\t"os"\n\t"path/filepath"',
    "add os import",
    '\t"os"',
)
source = replace_once(
    source,
    'r.Handle("/enroll/qrcode.js", h(s.enrollAsset("vendor/qrcodejs/qrcode.min.js"))).Methods("GET", "HEAD")',
    'r.Handle("/enroll/qrcode.js", h(s.enrollAsset("vendor/qrcodejs/qrcode.min.js"))).Methods("GET", "HEAD")\n\tr.Handle("/enroll/chatter-handoff.js", h(s.enrollAsset("enroll/chatter-handoff.js"))).Methods("GET", "HEAD")',
    "register Chatter handoff script",
    'r.Handle("/enroll/chatter-handoff.js"',
)
source = replace_once(
    source,
    '\tCSRF    string\n}',
    '\tCSRF    string\n\tChatterOrigin string\n}',
    "add Chatter origin to enrollment page",
    '\tChatterOrigin string',
)
source = replace_once(
    source,
    '<script src="/enroll/enroll.js?v=2" defer></script>',
    '<script src="/enroll/enroll.js?v=2" defer></script>\n{{if .ChatterOrigin}}<script src="/enroll/chatter-handoff.js?v=1" defer></script>{{end}}',
    "load Chatter handoff script",
    '/enroll/chatter-handoff.js?v=1',
)
source = replace_once(
    source,
    '<body class="enroll-page" data-page="{{.Kind}}"{{if .CSRF}} data-csrf="{{.CSRF}}"{{end}}>',
    '<body class="enroll-page" data-page="{{.Kind}}"{{if .CSRF}} data-csrf="{{.CSRF}}"{{end}}{{if .ChatterOrigin}} data-chatter-origin="{{.ChatterOrigin}}"{{end}}>',
    "add configured Chatter origin to page",
    'data-chatter-origin="{{.ChatterOrigin}}"',
)
source = replace_once(
    source,
    '{{if .Again}}<button type="button" id="enroll-new" class="enroll-btn">Get a new code</button>\n{{end}}{{if .SignOut}}',
    '{{if .Again}}<button type="button" id="enroll-new" class="enroll-btn">Get a new code</button>\n{{end}}{{if and .Code .ChatterOrigin}}<button type="button" id="enroll-chatter" class="enroll-btn">Continue to Chatter</button>\n{{end}}{{if .SignOut}}',
    "add Chatter handoff button",
    'id="enroll-chatter"',
)
source = replace_once(
    source,
    'Code:  view, Again: !firstOnly, SignOut: true, CSRF: es.csrf})',
    'Code: view, Again: !firstOnly, SignOut: true, CSRF: es.csrf, ChatterOrigin: chatterHandoffOrigin()})',
    "enable Chatter handoff on issued code page",
    'ChatterOrigin: chatterHandoffOrigin()',
)
helper_marker = 'func chatterHandoffOrigin() string {'
helper = '''func chatterHandoffOrigin() string {
\traw := strings.TrimSpace(os.Getenv("MESHRELAY_CHATTER_ORIGIN"))
\tif raw == "" {
\t\treturn ""
\t}
\tu, err := url.Parse(raw)
\tif err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Opaque != "" ||
\t\tu.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
\t\treturn ""
\t}
\treturn u.Scheme + "://" + u.Host
}

'''
anchor = '// Pages that say why there is no code. One per reason; the "not set up"\n'
source = replace_once(source, anchor, helper + anchor, "add Chatter origin validation", helper_marker)

# Remove duplicate lines left by earlier runs of this helper. Only these two
# exact Chatter additions are normalized; other source lines are untouched.
for line in (
    '\tr.Handle("/enroll/chatter-handoff.js", h(s.enrollAsset("enroll/chatter-handoff.js"))).Methods("GET", "HEAD")',
    '{{if .ChatterOrigin}}<script src="/enroll/chatter-handoff.js?v=1" defer></script>{{end}}',
):
    repeated = f"{line}\n{line}"
    while repeated in source:
        source = source.replace(repeated, line, 1)

# The helper function was also inserted by earlier runs. Collapse repeated
# copies so a source checkout patched more than once still compiles.
while helper + helper in source:
    source = source.replace(helper + helper, helper, 1)

asset = Path(__file__).with_name("enroll").joinpath("chatter-handoff.js").read_text()
asset_path = Path("web/enroll/chatter-handoff.js")
asset_path.parent.mkdir(parents=True, exist_ok=True)
if asset_path.exists() and asset_path.read_text() != asset:
    raise SystemExit(f"{asset_path} exists with different contents; inspect it before replacing")
asset_path.write_text(asset)
source_path.write_text(source)
print("Applied Chatter handoff changes to self_enroll.go and web/enroll/chatter-handoff.js")
print("Set MESHRELAY_CHATTER_ORIGIN to the exact CloudTAK HTTPS origin before rebuilding MeshRelayServer.")
