#!/usr/bin/env bash
# Tests the skill itself: the templates' unit tests and type check, and check-server.sh.
# Usage: test.sh [node-project-dir]
#   With no argument, installs the packages in scripts/test/package.json into
#   scripts/test/node_modules (first run only) and uses them.
#   node-project-dir: instead, any project with vitest, typescript, three,
#   @types/three, @sparkjsdev/spark, @mapbox/vector-tile and pbf installed.
set -u
skill=$(cd "$(dirname "$0")/.." && pwd)
if [ $# -ge 1 ]; then
  proj=$(cd "$1" && pwd) || exit 2
else
  proj="$skill/scripts/test"
  if [ ! -x "$proj/node_modules/.bin/vitest" ]; then
    echo "== installing test packages into $proj/node_modules"
    (cd "$proj" && npm install --no-package-lock --no-audit --no-fund --silent) || exit 2
  fi
fi
mods="$proj/node_modules"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
failures=0

echo "== templates: vitest"
# The templates sit outside any project: resolve their packages from the given one.
cat > "$tmp/vitest.config.mjs" <<JS
export default {
  root: "$skill/templates",
  cacheDir: "$tmp/vite-cache",
  resolve: { alias: ["three", "pbf", "@mapbox/vector-tile", "@sparkjsdev/spark"].map((p) => ({ find: new RegExp("^" + p + "$"), replacement: "$mods/" + p })) },
};
JS
(cd "$proj" && "$mods/.bin/vitest" run --config "$tmp/vitest.config.mjs") || failures=$((failures + 1))

echo "== templates: tsc"
cat > "$tmp/tsconfig.json" <<JSON
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "strict": true,
    "noEmit": true, "skipLibCheck": true, "lib": ["ES2022", "DOM"], "types": [],
    "paths": { "*": ["$mods/@types/*", "$mods/*"] } },
  "include": ["$skill/templates/*.ts"] }
JSON
"$mods/.bin/tsc" -p "$tmp/tsconfig.json" && echo "ok" || failures=$((failures + 1))

echo "== scripts: check-server.sh"
"$skill/scripts/test/check-server.test.sh" || failures=$((failures + 1))

echo; [ $failures -eq 0 ] && echo "All skill tests passed." || echo "$failures suite(s) failed."
exit $failures
