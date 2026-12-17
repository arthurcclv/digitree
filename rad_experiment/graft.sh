#!/usr/bin/env bash
# One RAD tree from two: aerial above, merged below. See spec.md.
#   ./graft.sh [--cut m] [--top m] [--aerial-dz m] [--tint] [--out dir]
#   ./graft.sh --test
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tile=32651-352100-2770900
spark_tag=v2.4.0
image=rust:1.88-bookworm
out=hybrid
test=
args=()
while [ $# -gt 0 ]; do
  case $1 in
    --out) out=${2:?--out needs a directory}; shift 2 ;;
    --test) test=1; shift ;;
    *) args+=("$1"); shift ;;
  esac
done
case $out in
  */*|.*|-*|aerial|merged|graft|viewer) echo "graft.sh: --out must be a plain name that is not an input, not $out" >&2; exit 1 ;;
esac

# Spark's source, cargo's downloads and the build persist here between runs.
run() { docker run --rm -v "rad-graft-$spark_tag:/cache" -v "$here/graft:/src:ro" "$@"; }
setup='set -euo pipefail
  if [ ! -d /cache/spark ]; then
    git clone -q --depth 1 --branch '$spark_tag' https://github.com/sparkjsdev/spark /cache/spark.new 2> /dev/null
    mv /cache/spark.new /cache/spark
  fi
  mkdir -p /cache/graft && cp -R /src/. /cache/graft/ && cd /cache/graft
  cp /cache/spark/rust/Cargo.lock .  # the versions build-lod itself uses
  export CARGO_HOME=/cache/cargo CARGO_TARGET_DIR=/cache/target'

if [ -n "$test" ]; then
  run "$image" bash -c "$setup; cargo test -q --release"
  exit
fi

work=$(mktemp -d "$here/.graft.XXXXXX")
trap 'rm -rf "${work:?}"' EXIT
run -v "$here/aerial:/aerial:ro" -v "$here/merged:/merged:ro" -v "$work:/out" "$image" \
  bash -c "$setup; cargo build -q --release; /cache/target/release/graft /aerial /merged /out $tile \"\$@\"; chown -R $(id -u):$(id -g) /out" \
  graft ${args[@]+"${args[@]}"}

mkdir -p "$here/$out"
rm -f "${here:?}/${out:?}/${tile:?}"-lod.rad "${here:?}/${out:?}/${tile:?}"-lod-*.radc
mv "$work"/* "$here/$out/"
echo "wrote $out/: $(ls "$here/$out" | grep -c radc) chunks, $(du -sh "$here/$out" | cut -f1)"
