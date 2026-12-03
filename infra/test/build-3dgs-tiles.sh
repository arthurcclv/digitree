#!/usr/bin/env bash
# The splat wrapper's test suite.
#
# Copies the real scripts/build-3dgs-tiles.sh, with the modules it runs
# (source-stamps.mjs, file-fingerprint.mjs, scan-folders.mjs), into a scratch infra/ whose
# process-splat.sh, splat-mosaic.mjs, build-lod.sh and load.sh are stubs that
# log how they were called, write a clean file where the real clean would,
# and fail when told to. The steps have their own suites; this one tests only
# what the wrapper decides (specs/build-3dgs-tiles.md). Needs node; no Docker,
# no database, and data/ is never touched.
#
#   ./test/build-3dgs-tiles.sh   # from infra/; test/run.sh also runs it
set -euo pipefail
cd "$(dirname "$0")/.."

pass=0
fail=0

ok()   { printf '  \033[32mok\033[0m   %s\n' "$1"; pass=$((pass + 1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n       %s\n' "$1" "$2"; fail=$((fail + 1)); }
case_() { printf '\n%s\n' "$1"; }

expect() {
  local label=$1 actual=$2 want=$3
  if [ "$actual" = "$want" ]; then ok "$label"; else bad "$label" "want [$want], got [$actual]"; fi
}

expect_contains() {
  local label=$1 haystack=$2 needle=$3
  case "$haystack" in
    *"$needle"*) ok "$label" ;;
    *) bad "$label" "output does not mention [$needle]: $haystack" ;;
  esac
}

command -v node > /dev/null || { echo "error: node is not on PATH" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# A scratch infra/ with the real wrapper and stub steps. Each stub appends a
# line to $LOG; FAIL_STEP names the step (clean:<scan>, mosaic, lod, load)
# that exits 3. The clean stub writes clean/<scan>.ply from the original.
I=$work/infra
mkdir -p "$I/scripts"
cp scripts/build-3dgs-tiles.sh scripts/source-stamps.mjs scripts/file-fingerprint.mjs scripts/scan-folders.mjs "$I/scripts/"
cat > "$I/scripts/process-splat.sh" <<'EOF'
#!/usr/bin/env bash
infra=$(cd "$(dirname "$0")/.." && pwd)
clean=${SPLATS_CLEAN_DIR:-$infra/data/3dgs/clean}
echo "clean $1 ${MARK:-}" | sed 's/ *$//' >> "$LOG"
[ "${FAIL_STEP:-}" != "clean:$1" ] || exit 3
mkdir -p "$clean"; cat "${SPLATS_ORIGINAL_DIR:-$infra/data/3dgs/original}/$1/point_cloud.ply" > "$clean/$1.ply"
EOF
cat > "$I/scripts/splat-mosaic.mjs" <<'EOF'
import fs from 'fs';
fs.appendFileSync(process.env.LOG, ['mosaic', ...process.argv.slice(2), process.env.MARK].filter(Boolean).join(' ') + '\n');
if (process.env.FAIL_STEP === 'mosaic') process.exit(3);
EOF
cat > "$I/scripts/build-lod.sh" <<'EOF'
#!/usr/bin/env bash
echo "lod $* ${MARK:-}" | tr -s ' ' | sed 's/ *$//' >> "$LOG"
[ "${FAIL_STEP:-}" != lod ] || exit 3
EOF
cat > "$I/load.sh" <<'EOF'
#!/usr/bin/env bash
echo "load ${MARK:-}" | sed 's/ *$//' >> "$LOG"
[ "${FAIL_STEP:-}" != load ] || exit 3
EOF
chmod +x "$I/scripts/"*.sh "$I/load.sh"

O=$I/data/3dgs/original
C=$I/data/3dgs/clean
export LOG=$work/log
# scan <name> <content>: an original folder with a point cloud and a config.
scan() { mkdir -p "$O/$1"; printf '%s' "$2" > "$O/$1/point_cloud.ply"; echo '{"type": "merged"}' > "$O/$1/process_splat_config.json"; }
# w [args] [VAR=value…] (an argument holding '=' is the environment): runs the wrapper, setting $out, $status and $steps.
w() {
  local args=() envs=()
  for a in "$@"; do case $a in *=*) envs+=("$a") ;; *) args+=("$a") ;; esac; done
  : > "$LOG"
  status=0
  out=$(env ${envs[@]+"${envs[@]}"} "$I/scripts/build-3dgs-tiles.sh" ${args[@]+"${args[@]}"} 2>&1) || status=$?
  steps=$(paste -sd'|' "$LOG")
}
stampsha() { node -e 'const s = require(process.argv[1]); console.log(s.files.map(f => f.path + ":" + f.sha256.slice(0, 8)).join(" "))' "$C/$1.source.json"; }
stampmtime() { node -e 'const s = require(process.argv[1]); console.log(s.files.find(f => f.path === process.argv[2]).mtime_ns)' "$C/$1.source.json" "$2"; }

case_ "update"
scan B bee; scan A ay
w
expect "first run: both new, cleaned in byte order, then mosaic and trees" "$steps" "clean A|clean B|mosaic|lod"
expect_contains "  the plan names them" "$out" "==> new: A, B"
expect_contains "  ends pointing at load.sh" "$out" "next: ./load.sh"
expect_contains "  and says how long it took" "$out" "==> done in "
expect "  each scan stamped with its files' hashes" "$(stampsha A)" \
  "point_cloud.ply:$(printf ay | sha256sum | cut -c1-8) process_splat_config.json:$(echo '{"type": "merged"}' | sha256sum | cut -c1-8)"
expect "  and no marker left" "$(ls "$C" | grep -c pending || true)" 0

w
expect "nothing changed: nothing cleaned, mosaic and trees still run" "$steps" "mosaic|lod"
expect_contains "  2 scans up to date" "$out" "==> 2 scans up to date"

scan C sea
w
expect "a folder added: only it is cleaned" "$steps" "clean C|mosaic|lod"
expect_contains "  as new" "$out" "==> new: C"

printf 'bee2' > "$O/B/point_cloud.ply"
w
expect "a file rewritten with other bytes: that scan is cleaned" "$steps" "clean B|mosaic|lod"
expect_contains "  as changed" "$out" "==> changed: B"
echo note > "$O/B/notes.txt"
w
expect "a file added: changed" "$steps" "clean B|mosaic|lod"
rm "$O/B/notes.txt"
w
expect "a file deleted: changed" "$steps" "clean B|mosaic|lod"
touch "$O/B/.DS_Store"; mkdir -p "$O/B/.hidden"; echo x > "$O/B/.hidden/f"
w
expect "a .DS_Store or hidden folder added: nothing" "$steps" "mosaic|lod"
mkdir -p "$O/B/sub"; echo deep > "$O/B/sub/f.txt"
w
expect "a file added in a subfolder: changed" "$steps" "clean B|mosaic|lod"
expect "  and the stamp lists it by its path" "$(stampsha B | grep -o 'sub/f.txt')" "sub/f.txt"

before=$(stampmtime A point_cloud.ply)
touch -d '2001-01-01' "$O/A/point_cloud.ply"
w
expect "a file touched: not cleaned" "$steps" "mosaic|lod"
after=$(stampmtime A point_cloud.ply)
[ "$after" != "$before" ] && ok "  its stamp's mtime brought up to date" || bad "  its stamp's mtime brought up to date" "still $before"
cp "$O/A/point_cloud.ply" "$work/a"; mv "$work/a" "$O/A/point_cloud.ply"
w
expect "a file rewritten with the same bytes: not cleaned" "$steps" "mosaic|lod"

# Other bytes, same size, the old mtime put back: only --rehash sees it.
touch -r "$O/A/point_cloud.ply" "$work/ref"
printf 'AY' > "$O/A/point_cloud.ply"; touch -r "$work/ref" "$O/A/point_cloud.ply"
w
expect "same size and mtime, other bytes: an update does not see it" "$steps" "mosaic|lod"
w --rehash
expect "  --rehash does, and cleans the scan" "$steps" "clean A|mosaic|lod"

rm "$C/C.source.json"
# Working out the plan writes no adopted stamp: the wrapper writes it after
# printing the plan (spec, *What it does*, steps 1 and 2).
mkdir -p "$work/lists"
plan_out=$(node "$I/scripts/source-stamps.mjs" plan --original "$O" --clean "$C" --lists "$work/lists")
expect_contains "the plan alone labels a clean file without a stamp adopted" "$plan_out" "adopted C"
[ ! -e "$C/C.source.json" ] && ok "  and writes no stamp for it" || bad "  and writes no stamp for it" "C stamped while planning"
[ -f "$work/lists/C.adopted.json" ] && ok "  leaving its listing for the wrapper" || bad "  leaving its listing for the wrapper" "no listing"
rm -r "$work/lists"
if node "$I/scripts/source-stamps.mjs" plan --original "$O" > /dev/null 2>&1; then bad "the plan without --clean and --lists is refused" "it succeeded"; else ok "the plan without --clean and --lists is refused"; fi
w
expect "a clean file without a stamp: adopted, not cleaned" "$steps" "mosaic|lod"
expect_contains "  labelled adopted" "$out" "==> adopted: C"
[ -f "$C/C.source.json" ] && ok "  its stamp written" || bad "  its stamp written" "no $C/C.source.json"

mv "$O/C" "$work/C-original"
w
expect "a folder deleted: nothing cleaned" "$steps" "mosaic|lod"
expect_contains "  listed as gone" "$out" "==> gone (left out of the mosaic): C"
[ -f "$C/C.ply" ] && ok "  its clean file kept" || bad "  its clean file kept" "gone"
rm -r "$work/C-original" "$C/C.ply" "$C/C.source.json"

case_ "modes"
w --rebuild
expect "--rebuild: every scan cleaned, the mosaic --full, the trees --all" "$steps" "clean A|clean B|mosaic --full|lod --all"
expect_contains "  labelled rebuild" "$out" "==> rebuild: A, B"
case $out in *"==> changed:"*) bad "  none labelled changed" "$out" ;; *) ok "  none labelled changed" ;; esac
expect_contains "  and none up to date" "$out" "==> 0 scans up to date"
w --load
expect "--load: load.sh runs last" "$steps" "mosaic|lod|load"
case $out in *"next: ./load.sh"*) bad "  and no 'next' line" "$out" ;; *) ok "  and no 'next' line" ;; esac
w --load --rebuild
w2=$steps
w --rebuild --load
expect "arguments in any order give the same steps" "$steps" "$w2"
scan D dee
rm "$C/A.source.json"
w --dry-run
expect "--dry-run: no step ran" "$steps" ""
expect_contains "  the plan printed" "$out" "==> new: D"
expect_contains "  and the steps it would run" "$out" "process-splat.sh D"
[ ! -e "$C/A.source.json" ] && ok "  nothing written, not even an adopted stamp" || bad "  nothing written, not even an adopted stamp" "A stamped"
w --dry-run --rebuild --load
expect_contains "--dry-run --rebuild --load: the steps it would run" "$out" "splat-mosaic.mjs --full"
expect_contains "  ending with load.sh" "$out" "load.sh"
w
rm -r "$O/D" "$C/D.ply" "$C/D.source.json"

case_ "failures"
scan E e; scan F f; scan G g
w FAIL_STEP=clean:F
expect "the second of three cleans fails: the third and the steps after did not run" "$steps" "clean E|clean F"
expect "  the exit status is the step's" "$status" 3
expect_contains "  the message names the step and what did not run" "$out" \
  "build-3dgs-tiles: process-splat.sh F failed (exit 3); process-splat.sh G; splat-mosaic.mjs; build-lod.sh did not run"
[ -f "$C/E.source.json" ] && ok "  the first is stamped" || bad "  the first is stamped" "no stamp"
w
expect "the next run cleans the failed one and the third only" "$steps" "clean F|clean G|mosaic|lod"
expect_contains "  both new" "$out" "==> new: F, G"

printf 'e2' > "$O/E/point_cloud.ply"
w FAIL_STEP=clean:E
[ -f "$C/E.source.pending" ] && ok "a changed scan's clean fails: its marker stays" || bad "a changed scan's clean fails: its marker stays" "no marker"
printf 'e' > "$O/E/point_cloud.ply"
w
expect "  the next run cleans it again, though its folder is as stamped" "$steps" "clean E|mosaic|lod"
expect_contains "  labelled changed" "$out" "==> changed: E"
[ ! -e "$C/E.source.pending" ] && ok "  and the marker is gone after" || bad "  and the marker is gone after" "still there"

w FAIL_STEP=mosaic --load
expect "a failing mosaic: build-lod.sh and load.sh did not run" "$steps" "mosaic"
expect_contains "  named" "$out" "splat-mosaic.mjs failed (exit 3); build-lod.sh; load.sh did not run"
w FAIL_STEP=mosaic --rebuild
expect_contains "a failing mosaic under --rebuild is named as it was printed" "$out" \
  "build-3dgs-tiles: splat-mosaic.mjs --full failed (exit 3); build-lod.sh --all did not run"
w FAIL_STEP=lod --load
expect "a failing build-lod.sh: load.sh did not run" "$steps" "mosaic|lod"
w FAIL_STEP=load --load
expect "a failing load.sh: exit status passed on" "$status" 3
expect_contains "  named, with nothing after it" "$out" "build-3dgs-tiles: load.sh failed (exit 3)"
case $out in *"did not run"*) bad "  and no 'did not run'" "$out" ;; *) ok "  and no 'did not run'" ;; esac

case_ "refusals"
w A
expect "a scan name: exit 2" "$status" 2
expect "  no step ran" "$steps" ""
expect_contains "  and why" "$out" "scans are not named"
w --force
expect "an unknown flag: exit 2" "$status" 2
expect "  no step ran" "$steps" ""
mv "$O" "$work/O"; mkdir "$O"
w
expect "no scans in original/: exit 1" "$status" 1
expect "  no step ran" "$steps" ""
rmdir "$O"; mv "$work/O" "$O"

case_ "environment"
O2=$work/o2 C2=$work/c2
mkdir -p "$O2/Z"; printf 'z' > "$O2/Z/point_cloud.ply"
w SPLATS_ORIGINAL_DIR=$O2 SPLATS_CLEAN_DIR=$C2 MARK=m
expect "the overrides decide the scans, and the environment reaches every step" "$steps" "clean Z m|mosaic m|lod m"
[ -f "$C2/Z.source.json" ] && ok "  the stamp is in the overridden clean folder" || bad "  the stamp is in the overridden clean folder" "missing"

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
