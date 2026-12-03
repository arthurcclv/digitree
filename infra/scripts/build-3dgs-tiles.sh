#!/usr/bin/env bash
# Bring the splat tiles and their trees in line with data/3dgs/original/, the
# single control point: clean every scan that is new or whose folder changed,
# then run the mosaic and the trees, each of which rebuilds only what changed.
#
#   ./scripts/build-3dgs-tiles.sh              # update
#   ./scripts/build-3dgs-tiles.sh --dry-run    # print what an update would clean, and stop
#   ./scripts/build-3dgs-tiles.sh --rehash     # hash every original file, not only touched ones
#   ./scripts/build-3dgs-tiles.sh --rebuild    # clean every scan, rebuild every tile and tree
#   ./scripts/build-3dgs-tiles.sh --load       # either, then ./load.sh
#
# A scan is cleaned when it has no clean/<scan>.ply (new), or when a file in
# original/<scan>/ was added, deleted, or has another SHA-256 than its source
# stamp, clean/<scan>.source.json, records (changed). A file is hashed only
# when its size or mtime differ from the stamp's, unless --rehash. A clean
# file with no stamp is taken as current and stamped (adopted). A clean file
# whose original folder is gone is left out by the mosaic and never deleted.
#
# The steps are scripts/process-splat.sh, scripts/splat-mosaic.mjs and
# scripts/build-lod.sh (no argument: the stale trees; --all with --rebuild),
# unchanged; this adds no processing. The spec is
# specs/build-3dgs-tiles.md.
set -euo pipefail

infra=$(cd "$(dirname "$0")/.." && pwd)
# Every step runs from infra/, as each expects.
cd "$infra"
original_dir=${SPLATS_ORIGINAL_DIR:-$infra/data/3dgs/original}
clean_dir=${SPLATS_CLEAN_DIR:-$infra/data/3dgs/clean}

usage() { echo "usage: $0 [--rebuild] [--dry-run] [--rehash] [--load]" >&2; exit 2; }

rebuild=0 dry=0 rehash=0 load=0
for a in "$@"; do
  case $a in
    --rebuild) rebuild=1 ;;
    --dry-run) dry=1 ;;
    --rehash) rehash=1 ;;
    --load) load=1 ;;
    -h|--help) usage ;;
    -*) echo "error: unknown option '$a'" >&2; usage ;;
    *) echo "error: '$a': scans are not named; the folders of $original_dir decide" >&2; usage ;;
  esac
done

# The source stamps (specs/build-3dgs-tiles.md, *Which scans need cleaning*)
# are source-stamps.mjs's: which scans need cleaning, and each folder's listing.
stamps() { node "$infra/scripts/source-stamps.mjs" "$@"; }

# install_stamp <listing> <scan>: the listing as the scan's stamp, through a
# temporary file in clean/, renamed into place.
install_stamp() {
  mv "$1" "$clean_dir/.$2.source.json.tmp"
  mv "$clean_dir/.$2.source.json.tmp" "$clean_dir/$2.source.json"
}

[ -d "$original_dir" ] || { echo "error: no scans: $original_dir is not a folder" >&2; exit 1; }
[ "$dry" = 1 ] || mkdir -p "$clean_dir"

lists=$(mktemp -d)
trap 'rm -rf "$lists"' EXIT
plan_flags=()
[ "$rebuild" = 0 ] || plan_flags+=(--rebuild)
[ "$rehash" = 0 ] || plan_flags+=(--rehash)
[ "$dry" = 0 ] || plan_flags+=(--dry-run)
plan=$(stamps plan --original "$original_dir" --clean "$clean_dir" --lists "$lists" ${plan_flags[@]+"${plan_flags[@]}"})
group() { awk -v l="$1" '$1 == l { print $2 }' <<< "$plan"; }
mapfile -t new < <(group new)
mapfile -t changed < <(group changed)
mapfile -t rebuilt < <(group rebuild)
mapfile -t adopted < <(group adopted)
mapfile -t gone < <(group gone)
current=$(group current | grep -c . || true)
total=$(( ${#new[@]} + ${#changed[@]} + ${#rebuilt[@]} + ${#adopted[@]} + current ))
[ "$total" -gt 0 ] || { echo "error: no scans in $original_dir" >&2; exit 1; }

# say <heading> <name>…: one plan line, only when there are names.
say() { [ $# -gt 1 ] || return 0; local h=$1 list; shift; list=$(printf '%s, ' "$@"); echo "==> $h ${list%, }"; }
say "new:" ${new[@]+"${new[@]}"}
say "changed:" ${changed[@]+"${changed[@]}"}
say "rebuild:" ${rebuilt[@]+"${rebuilt[@]}"}
say "adopted:" ${adopted[@]+"${adopted[@]}"}
say "gone (left out of the mosaic):" ${gone[@]+"${gone[@]}"}
echo "==> $current scans up to date"

# Cleaned in byte order: the plan lists scans that way.
mapfile -t to_clean < <(awk '$1 == "new" || $1 == "changed" || $1 == "rebuild" { print $2 }' <<< "$plan")
mosaic_args=() lod_args=()
[ "$rebuild" = 0 ] || { mosaic_args=(--full); lod_args=(--all); }
# Each step's label, as printed before it runs and named when it fails; run
# takes the next one.
steps=()
for s in ${to_clean[@]+"${to_clean[@]}"}; do steps+=("process-splat.sh $s"); done
steps+=("splat-mosaic.mjs${mosaic_args[*]:+ ${mosaic_args[*]}}" "build-lod.sh${lod_args[*]:+ ${lod_args[*]}}")
[ "$load" = 0 ] || steps+=("load.sh")

if [ "$dry" = 1 ]; then
  echo "==> would run:"
  printf '      %s\n' "${steps[@]}"
  exit 0
fi

# The adopted scans' stamps, after the plan is printed (spec, *What it does*).
for s in ${adopted[@]+"${adopted[@]}"}; do install_stamp "$lists/$s.adopted.json" "$s"; done

start=$SECONDS
step_i=0
# run <progress> <command…>: the next step, printed as "==> <progress><label>";
# on failure, name it and the steps after it.
run() {
  local label=${steps[$step_i]} progress=$1; shift
  step_i=$((step_i + 1))
  echo "==> $progress$label"
  local status=0
  "$@" || status=$?
  if [ "$status" -ne 0 ]; then
    local list
    list=$(printf '%s; ' "${steps[@]:$step_i}"); list=${list%; }
    echo "build-3dgs-tiles: $label failed (exit $status)${list:+; $list did not run}" >&2
    exit "$status"
  fi
}

n=${#to_clean[@]} i=0
for s in ${to_clean[@]+"${to_clean[@]}"}; do
  i=$((i + 1))
  marker=$clean_dir/$s.source.pending
  : > "$marker"
  # The folder as the clean starts: a file changed during it leaves the scan changed.
  stamps snapshot --folder "$original_dir/$s" --scan "$s" --reference "$lists/$s.json" --out "$lists/$s.next.json"
  run "[$i/$n] " "$infra/scripts/process-splat.sh" "$s"
  install_stamp "$lists/$s.next.json" "$s"
  rm -f "$marker"
done

run "" node "$infra/scripts/splat-mosaic.mjs" ${mosaic_args[@]+"${mosaic_args[@]}"}
run "" "$infra/scripts/build-lod.sh" ${lod_args[@]+"${lod_args[@]}"}
if [ "$load" = 1 ]; then
  run "" "$infra/load.sh"
else
  echo "next: ./load.sh"
fi
el=$((SECONDS - start))
echo "==> done in $((el / 60))m$((el % 60))s"
