#!/usr/bin/env bash
# Checks a 3DGS tile server the way Spark and the browser will use it.
# Usage: check-server.sh <martin-base> <files-base> <z/x/y> <stem> [layer] [lod-dir]
#   e.g. check-server.sh http://<host>:3001 http://<host>:3080 14/13723/7014 32651-352600-2770000
# Exit status: number of failed checks. Fixes: references/tile-server-contract.md, *Server checks*.
set -u
MARTIN=${1:?martin base URL}; FILES=${2:?files base URL}; ZXY=${3:?z/x/y of an index tile with captures}
STEM=${4:?capture stem, e.g. the file name without .ply}; LAYER=${5:-splats}; LOD=${6:-3dgs-lod}
ORIGIN='http://example.invalid'
fails=0
ok()   { printf '  ok    %s\n' "$1"; }
bad()  { printf '  FAIL  %s\n' "$1"; fails=$((fails + 1)); }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }
hdr()  { curl -s -D - -o /dev/null --max-time 10 "$@" | tr -d '\r'; }
# The value of one response header (lower-cased), from `hdr` output on stdin.
header() { grep -i "^$1:" | head -n1 | cut -d: -f2- | tr 'A-Z' 'a-z'; }

echo "Martin: $MARTIN"
# Martin's catalog is {"tiles": {"<source>": {...}, ...}}: look for the source as a key.
if curl -s --max-time 10 "$MARTIN/catalog" | grep -Eq "\"$LAYER\"[[:space:]]*:[[:space:]]*\{"; then
  ok "catalog lists source '$LAYER'"
else
  bad "catalog does not list source '$LAYER' (or Martin unreachable)"
fi
c=$(code "$MARTIN/$LAYER/$ZXY")
case $c in
  200) ok "index tile $ZXY: 200" ;;
  204) bad "index tile $ZXY: 204 (no captures there; pick a tile that has some)" ;;
  *)   bad "index tile $ZXY: HTTP $c" ;;
esac
if hdr -H "Origin: $ORIGIN" "$MARTIN/$LAYER/$ZXY" | grep -qi '^access-control-allow-origin:'; then
  ok "index tile CORS"
else
  bad "index tile sends no Access-Control-Allow-Origin"
fi

echo "Files: $FILES"
RAD="$FILES/$LOD/$STEM-lod.rad"
c=$(code -H 'Range: bytes=0-15' "$RAD")
if [ "$c" = 206 ]; then ok ".rad Range request: 206"; else bad ".rad Range request: HTTP $c (want 206; a proxy may strip Range)"; fi
h=$(hdr -H "Origin: $ORIGIN" -H 'Range: bytes=0-15' "$RAD")
if echo "$h" | grep -qi '^access-control-allow-origin:'; then ok ".rad CORS allow-origin"; else bad ".rad sends no Access-Control-Allow-Origin"; fi
if echo "$h" | header access-control-expose-headers | grep -q 'content-range'; then ok ".rad exposes Content-Range"; else bad ".rad does not expose Content-Range"; fi
# Preflight: a cross-origin Range request needs the server to allow the `range` header.
h=$(hdr -X OPTIONS -H "Origin: $ORIGIN" -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: range' "$RAD")
c=$(echo "$h" | head -n1 | awk '{print $2}')
allowed=$(echo "$h" | header access-control-allow-headers)
case $c in
  200|204)
    if echo "$allowed" | grep -Eq '(^|[ ,])(range|\*)([ ,]|$)'; then ok "preflight: $c, allows Range"
    else bad "preflight: $c, but Access-Control-Allow-Headers does not include Range ('${allowed# }')"; fi ;;
  *) bad "preflight: HTTP ${c:-none}" ;;
esac
# A ranged GET, as Spark fetches it (some static servers refuse HEAD).
c=$(code -H 'Range: bytes=0-0' "$FILES/$LOD/$STEM-lod-0.radc")
case $c in
  200|206) ok "chunk 0 (.radc) present: $c" ;;
  *) bad "chunk 0 $STEM-lod-0.radc: HTTP $c (built without --rad-chunked?)" ;;
esac

echo
if [ $fails -eq 0 ]; then echo "All checks passed."; else echo "$fails check(s) failed."; fi
exit $fails
