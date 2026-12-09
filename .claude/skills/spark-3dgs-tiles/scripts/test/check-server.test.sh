#!/usr/bin/env bash
# Runs check-server.sh against stub_server.py with and without each fault.
set -u
here=$(cd "$(dirname "$0")" && pwd)
port=${PORT:-38411}
failures=0

expect() { # <fault> <want-exit> <check-name-that-must-fail-or-empty>
  local fault=$1 want=$2 needle=$3 out status pid
  python3 -I "$here/stub_server.py" "$port" "$fault" & pid=$!
  for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$port/catalog" && break; sleep 0.1; done
  out=$("$here/../check-server.sh" "http://127.0.0.1:$port" "http://127.0.0.1:$port" 14/13723/7014 32651-352600-2770000)
  status=$?
  kill "$pid"; wait "$pid" 2>/dev/null
  if [ "$status" != "$want" ] || { [ -n "$needle" ] && ! echo "$out" | grep -q "FAIL  $needle"; }; then
    echo "not ok: fault=$fault exit=$status (want $want)"; echo "$out"; failures=$((failures + 1))
  else
    echo "ok: fault=$fault exit=$status"
  fi
}

expect none 0 ""
expect no-head 0 ""                        # a ranged GET, not HEAD, finds the chunk
expect no-range-allow 1 "preflight"        # a 204 preflight that omits Range fails
expect catalog-desc-only 1 "catalog"       # the word in a description is not a source
expect no-cors 4 "preflight"               # index tile, .rad allow-origin, expose headers, preflight
exit $failures
