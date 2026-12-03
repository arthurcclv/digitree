# CLAUDE.md — `infra/`

Guidance for the local data stack. The repo-wide rules live in the root
`CLAUDE.md`; this file covers what is specific to `infra/`.

## What this is

Postgres + PostGIS with a Martin tile server in front of it, run locally with
Docker Compose. It serves the Taipei tree inventory — plus any custom trees
dropped into `data/custom/` — to `app/` as Mapbox Vector Tiles, and the
Gaussian splat captures in `data/3dgs/`, as a mosaic of 100 m tiles: their
placements as tiles from Martin, their LoD trees from a static `files`
service. It is a
**development fixture**: credentials are trivial, ports bind to `127.0.0.1`
by default, and there is no deployment story beyond the settings below. Do not
add more without a decision entry. `MARTIN_PORT` moves Martin's host port off
a taken `:3000` (DECISIONS 2026-10-12), and `FILES_PORT` is its twin for the
`files` service (default `:3080`), and `POSTGIS_PORT` the same for the
database (default `:5432`, DECISIONS 2026-11-10). `PUBLISH_ADDR` (default `127.0.0.1`) opts
Martin and `files` in to serving other machines, for a frontend that talks
to them directly; `files-locations.conf` sends CORS headers for that
(`specs/network-access.md`, DECISIONS 2026-11-06). The app is one of those
frontends: it has no proxy, and its browser fetches both servers at the
build-time origins `VITE_TILES_URL` and `VITE_FILES_URL`
(`app/src/lib/tiles/specs/origins.md`, DECISIONS 2026-11-07). So a remote
deploy needs `PUBLISH_ADDR` set, and the app built with that host's address;
a moved port moves the matching origin. `files` also serves HTTPS
with HTTP/2 on `FILES_TLS_PORT` (default `:3443`), beside its plain HTTP,
when the operator puts `cert.pem` and `key.pem` in `FILES_TLS_DIR` (default
`tls/`); with neither it serves plain HTTP only, and with one it refuses to
start (`specs/files-http2.md`). `db` is never published
beyond `127.0.0.1`, whatever `PUBLISH_ADDR` says.

`infra/` has no `DECISIONS.md` of its own. Its decisions — the drop-in schema,
the cleaning rules, the published property names — are recorded in
`app/ai/DECISIONS.md`, beside the app decisions that depend on them, and a
change here that needs one appends it there.

```
docker-compose.yml   postgis/postgis + ghcr.io/maplibre/martin (pinned, 1.16.1)
                     + nginx (files)
martin.yaml          which tables are published, and under what names
files.conf           the files service's plain-HTTP listener (HTTP/1.1, :80)
files-tls.conf       its HTTPS listener (HTTP/2, :443), enabled by
                     files-tls.sh at container start only when tls/ holds
                     both cert.pem and key.pem; refuses to start on one
files-locations.conf what both listeners serve: data/3dgs/tiles/ read-only
                     at /3dgs/, data/3dgs/lod/ at /3dgs-lod/, with CORS
                     headers for any origin
tls/                 the operator's cert.pem + key.pem (gitignored; only
                     its README is in the repo)
sql/01_schema.sql    the trees and splats tables and their indexes
sql/02_load.sql      staging COPY -> normalise -> clean -> insert
sql/03_checks.sql    assertions over the loaded table; fails the load
sql/04_splats.sql    georef.csv -> validate -> place each tile -> splats
load.sh              the whole bring-up in one command; restarts Martin (it
                     reads the schema once) and files (a running container
                     can serve a stale bind mount after a rebuild)
scripts/             the splat tools, each an explicit step load.sh never runs:
  process-splat.sh   original/<scan>/ -> align -> footprint pruning ->
                     density, size and floater
                     cuts -> clean/<scan>.ply + <scan>.align.json; settings
                     from flag, else the scan's process_splat_config.json,
                     else the default; the config's `skip` drops steps
  process-splat-config.mjs
                     process-splat.sh's reader of that config: its shape
                     and types; each value's rule stays the script's, shared
                     with its flag; readType, the scan's `type` (aerial,
                     ground, merged), for the mosaic
  splat-align.mjs    process-splat.sh's align step: RTK + lidar -> one rigid
                     correction, in the PLY's own frame
  scanners/          what each scanner delivers, one module per scanner, found
                     by the PLY's `comment source` (specs/scanners.md):
                     l2pro.mjs, k2.mjs, lixel-l3.mjs; xgrids.mjs their shared
                     readers; index.mjs the registry
  splat-footprint.mjs
                     process-splat.sh's footprint pruning: the largest
                     26-connected group of occupied 1 m voxels
  splat-density-cut.mjs
                     process-splat.sh's density cut
  splat-table.mjs    those two steps' shared argument parsing, read and write
                     of a whole capture through splat-transform's library,
                     and their voxel grid (its keys, and the way back to x/y/z)
  build-3dgs-tiles.sh
                     the one command: cleans the scans of original/ that
                     are new or whose files' SHA-256 changed (stamps in
                     clean/<scan>.source.json), then the mosaic and
                     build-lod.sh (--rebuild: everything; --dry-run;
                     --rehash; --load)
  source-stamps.mjs  build-3dgs-tiles.sh's stamps: which scans need
                     cleaning (plan), and a folder's listing (snapshot)
  file-fingerprint.mjs
                     a file's size, mtime and SHA-256, the hash reused while
                     size and mtime match, and an atomic write: the one way
                     the wrapper, the mosaic and build-lod.sh tell a change
  scan-folders.mjs   the scans of original/ (its folders) and of clean/ (its
                     .ply files), in byte order: for the wrapper and mosaic
  splat-mosaic.mjs   every clean/<scan>.ply with an original/<scan>/ folder
                     -> one UTM frame -> 100 m tiles,
                     the best scan per 1 m voxel, merged scans only in a
                     column one reaches -> tiles/<tile>.ply,
                     tiles/mosaic.json, georef.csv; incremental: only the
                     tiles a changed scan reaches (--full: every tile)
  voxel-quality.mjs  the mosaic's per-voxel choice, behind its own seam
                     (name, version, score, choose)
  utm.mjs            WGS 84 <-> UTM, for splat-align and the tests
  ply-header.mjs     a scan's point_cloud.ply georeference and source, and a
                     PLY's body layout: for the mosaic and splat-align.mjs's
                     module choice
  build-lod.sh       tiles/<tile>.ply (one, several, the stale ones with no
                     argument, or every one with --all) -> Spark's
                     build-lod (v2.4.0, in Docker) -> lod/<tile>-lod.rad +
                     <tile>-lod-<n>.radc, the chunked tree the app draws,
                     + <tile>-lod.stamp.json; --adopt stamps old ones;
                     every file it leaves is the operator's, not root's
  lod-stamp.mjs      build-lod.sh's tree stamps: check and write
specs/               specs for the scripts (process-splat.md, splat-align.md,
                     scanners.md,
                     splat-mosaic.md, voxel-quality.md, build-lod.md,
                     build-3dgs-tiles.md),
                     network-access.md for who can reach Martin and files,
                     and files-http2.md for files' HTTPS listener
test/                fixture CSVs and run.sh, the loader's test suite, which
                     then runs each tool's: process-splat.sh; splat-align.sh
                     (+ splat-align-scene.mjs, its scan generator);
                     voxel-quality.sh (+ voxel-quality-cases.mjs);
                     splat-mosaic.sh (+ splat-mosaic-scene.mjs, its PLY
                     writer and reader); build-lod.sh; build-3dgs-tiles.sh
                     (stub steps); then the serving
                     config's: files.sh (files' CORS on both listeners,
                     HTTP/2 over HTTPS, the certificate's three cases and
                     a pair nginx rejects, on the pinned nginx) and
                     compose.sh (the addresses Compose publishes on);
                     compose-config.mjs reads one field of
                     `docker compose config` for those two and martin.sh.
                     Then load.sh: the real load.sh with a stub docker,
                     for its certificate check and summary.
                     martin.sh, apart: the pinned Martin
                     serves martin.yaml and allows other origins, against
                     the loaded dev database
data/                raw open-data extracts (gitignored, not redistributed)
data/custom/         optional drop-in CSVs, loaded as kind = 'custom'
data/3dgs/           splat captures and georef.csv (gitignored):
                     original/<scan>/ as delivered (+ an operator's
                     process_splat_config.json), clean/<scan>.ply as
                     aligned and cleaned (+ .align.json, .source.json),
                     tiles/<tile>.ply as
                     merged (+ mosaic.json), lod/<tile>-lod.rad and
                     -lod-<n>.radc as drawn (+ -lod.stamp.json)
```

Commands (run from `infra/`): `./load.sh` does everything, `./test/run.sh` runs
the loader against fixtures in a scratch database. The splat tools run from
here too. `original/` is the single control point: add, replace or delete a
scan's folder there, then `./scripts/build-3dgs-tiles.sh --load`, which
cleans only the new and changed scans and runs the mosaic and
`build-lod.sh`, each rebuilding only the tiles and trees that change.
By hand the order is `./scripts/process-splat.sh <scan>` per scan,
`node scripts/splat-mosaic.mjs`, `./scripts/build-lod.sh`, then
`./load.sh`. The three `.sh` tools (`process-splat.sh`, `build-lod.sh`,
`build-3dgs-tiles.sh`) find `data/` from their own location; the `.mjs` tools take their default paths
relative to the working directory, so they must run from here. `docker compose down` stops
it; `docker compose down -v` also discards the database volume, which is the
right way to start over.

## Rules

- **`sql/` is the source of truth for the data's shape**, the way a layer's
  `specs/spec.md` is for its behaviour. A column added to the table without the
  schema file changing is a bug.
- **Every SQL file is idempotent.** `01_schema.sql` drops and recreates the
  table; `02_load.sql` truncates and reloads all of it. Re-running `./load.sh`
  must always be safe, and must always leave the live schema identical to the
  file.
- **The loader takes its inputs as psql variables** (`street_csv`, `park_csv`,
  `custom_dir`; `splats_georef`, `splats_dir`,
  `splats_lod_dir` for the splats), defaulting to the mounted paths. That is what lets
  `test/run.sh` exercise the real SQL against fixtures instead of a second
  loader that drifts from it. A new input follows the same pattern.
- **A bad drop-in fails the load; it never half-loads it.** The whole load is
  one transaction, and a wrong header or a duplicate `TreeID` raises with the
  file named. Anything that would instead load a plausible-looking wrong value
  — a swapped LAT/LON, a shadowed city tree — must be made to fail instead.
- **Test a loader change in `test/`.** New cleaning rules, new columns and new
  failure modes each get a fixture and an assertion; `./test/run.sh` must be
  green before a load change lands.
- **Cleaning rules are documented where they are applied**, in the comment block
  above the insert in `02_load.sql`, with the specific values that motivated
  them. Open data is dirty in specific ways and a bare threshold teaches nobody
  why it is there.
- **A value that fails a cleaning rule becomes `NULL`, never clamped or
  zeroed.** An unmeasured trunk must not render as a thin one. Note that no
  measurement has an upper bound any more: height, diameter and canopy width
  keep any positive value, keying damage included. The `> 0` floor is the rule that remains, and
  it is load-bearing — 9,319 rows record a diameter of exactly `0`.
- **Never modify `data/`.** The extracts are treated as read-only inputs; every
  correction belongs in `02_load.sql` so it is reproducible and reviewable. The
  one thing a contributor *adds* there is a drop-in CSV under `data/custom/` —
  and the loader still never writes to it, in either direction. The exceptions
  are the splat pipeline's folders, each owned by one tool, derived from the
  step before it, and never edited by hand — change a tool's settings and
  re-run it:
  - `data/3dgs/clean/` (`<scan>.ply` and `.align.json`) is
    `process-splat.sh`'s, derived from `data/3dgs/original/`, which is
    read-only like the extracts (`specs/process-splat.md`) — but for one
    file an operator may add to a scan's folder: its
    `process_splat_config.json`, that scan's cut settings, which
    `process-splat.sh` reads (and the mosaic, for its `type`) and no tool
    writes. A scan that needs other
    settings records them there, not in a command line;
  - `data/3dgs/tiles/` and `data/3dgs/georef.csv` are `splat-mosaic.mjs`'s,
    built from every `clean/<scan>.ply` whose `original/<scan>/` exists
    (`specs/splat-mosaic.md`);
  - `data/3dgs/lod/` is `build-lod.sh`'s, derived from `tiles/`
    (`specs/build-lod.md`).
  `data/3dgs/source/` and `control_points.csv`, from before the mosaic, are
  no longer read or written.
- **The align step works in the PLY's own frame and never converts it.**
  `splat-align.mjs` moves Gaussians by one rigid correction within UTM less
  the header's offset, so the mosaic still places the scan by that offset;
  the handoff's `align.py` converts to ENU, and that part was left out on
  purpose. Its sampling is seeded, so a re-run is byte-identical, but a
  correction near 0.10 m can read `pass` or `corrected` with the seed — it
  is applied either way. The scan is read through the module in
  `scripts/scanners/` that its PLY's `comment source` names — never by
  sniffing which files are there — and `splat-align.mjs` itself knows no
  scanner. Its PLY's header is checked first, so a broken PLY is refused
  whatever its source. A scan with no module for its source, or missing a
  file its module reads, is skipped (exit 5); one failing validation (exit 4); both
  are served unaligned, not refused. Its specs are `specs/splat-align.md`
  and `specs/scanners.md`.
- **The splat processor's traps live in `process-splat.sh`,
  `process-splat-config.mjs`, `splat-table.mjs`,
  `splat-footprint.mjs` and
  `splat-density-cut.mjs`, with comments and tests**: `-V` compares `scale_*` in metres though the file
  stores log scale; a negative number passed to `node` without `--` is read as
  a node option; a config number must reach the script as a plain decimal,
  never `1e-7`, and is checked as that decimal, so one too small to write
  is refused as `0`; and splat-transform's `--stats`, `.csv` output and library
  report x and y negated relative to the coordinates `-V`/`-S` filter on (the
  density count does not care; footprint pruning's tie-break negates them
  back to compare in the file's coordinates; anything else that turns a reported position
  into a filter argument must negate it). Its `.ply` output keeps x and y as
  stored, which is what lets the mosaic place it by the original's offset.
  The footprint and density steps use splat-transform's library API, so the script refuses
  any version but 3.10.x. Its spec is `specs/process-splat.md`.
- **The mosaic reads PLY itself, never through splat-transform**, so the
  negation above never reaches it. Its tiles are fixed to the UTM grid, not
  to the data, and a run is byte-identical for the same clean scans. A run
  is incremental, rebuilding only the tiles a changed, added or removed scan
  reaches, by the fingerprints in the previous `mosaic.json`, and must write
  byte for byte what `--full` would: anything a tile's bytes depend on
  beyond its scans belongs in `mosaic.json`'s `settings`, which force a full
  run when they change. Which
  scan wins a voxel is `voxel-quality.mjs`'s alone, among the candidates
  the mosaic gives it: in a column a merged scan reaches, merged scans only
  (each scan's `type` is its config's, required, never defaulted). A change
  to its method or a constant raises its `version` and revises
  `specs/voxel-quality.md`, and the mosaic must not learn how it works.
  `SPLATS_QUALITY_MODULE` swaps it, for tests and experiments only.

## The contract with `app/`

`app/` reaches this stack over HTTP only — it never imports from `infra/`, and
the app must still run, minus the tree layers, with nothing here running.

Two names in `martin.yaml` are a published interface, not an internal detail:

| name | where it is set | what depends on it |
| --- | --- | --- |
| source id `trees` | `postgres.tables.trees` key | the tile path `/trees/{z}/{x}/{y}` and the app's `source.url` |
| MVT layer `trees` | the same key | the app's `source.sourceLayer` |

Renaming either breaks `app/src/layers/tree/` silently — the map simply renders
nothing. Change them together, and update the layer spec in the same commit.

`kind` is part of that interface too, not just the names above it: the app
colours and filters on the literal values `street`, `park` and `custom`, so
adding a fourth means editing `TreeKindFilter` in `app/src/layers/tree/index.ts`
and `TreeKind` in `treeLayer.ts`, plus the spec, in the same commit. Note that
`district`, `place`, `place_note` and `survey_date` are NULL on every `custom`
row — the drop-in schema has no columns for them — which is what `03_checks.sql`
asserts and what the app's spec promises. The mirror image holds for
`canopy_width_m`: only the drop-ins have a column for it (the optional
`CanopyWidth`), so it is NULL on every `street` and `park` row, and
`03_checks.sql` asserts that too. The app scales a tree's crown by it, so the
custom header's order is part of the interface as well:
`TreeID,TreeType,Diameter,TreeHeight[,CanopyWidth],LAT,LON`.

The published property names (`tree_id`, `kind`, `district`, `place`, `place_note`,
`species`, `height_m`, `diameter_cm`, `canopy_width_m`, `survey_date`) are equally
load-bearing: the app styles and filters on them by name, and its tree card shows
them (`place_note` and `survey_date` are published for the card alone,
`app/src/layers/tree/specs/tree-info.md`), and `tree_id` additionally deduplicates the tile-buffer repeats
that `querySourceFeatures` returns. Note that `id_column` makes `id` the MVT
*feature* id, which is not a property — so `tree_id` has to be listed explicitly
or the 3D layer silently renders nothing.

The splat captures are a second published interface, read by
`app/src/layers/splat/` (its spec: `app/src/layers/splat/specs/spec.md`):

| name | where it is set | what depends on it |
| --- | --- | --- |
| source id `splats` | `postgres.tables.splats` key | the tile path `/splats/{z}/{x}/{y}` and the app's `SPLATS.tiles` |
| MVT layer `splats` | the same key | the app's `SPLATS.sourceLayer` |
| `/3dgs/<file>` | `files-locations.conf` | the app's `SPLATS.files` (`<VITE_FILES_URL>/3dgs/`, fetched directly); a tile's `.ply`, which the app never fetches |
| `/3dgs-lod/<stem>-lod.rad`, `<stem>-lod-<n>.radc` | `files-locations.conf` | the app's `SPLATS.lodFiles` and `lodUrlOf`: what the layer draws, the header (by byte range) naming its chunk files beside it |

Its properties — `splat_id`, `file`, `bytes`, `ground_z`, `heading_deg`,
`scale`, `lng`, `lat`, `scans` — are read by name, as the tree properties are. The LoD file's name is
not a property: it is `file` less its extension, plus `-lod.rad`, a rule held
once on each side (`04_splats.sql`'s `splat_lod_problems` requires the file;
the app's `lodUrlOf` derives the URL), so a rename touches both. The File
rules are held the same way: `04_splats.sql` defines them once, as
session-temporary functions (`pg_temp.splat_file_problems`,
`splat_lod_problems`). The point is where the
capture's local `(0, 0)` lands, but snapped to the tile's grid (~0.54 m at the
app's z14), so it only says which tiles hold the capture. The origin the app
draws from is `lng`/`lat`: the same point as doubles, generated from `geom`; `heading_deg` is its local +y, clockwise from
north. Rename any of these together with the app's schema and spec.

A capture is a **tile of the mosaic** (`specs/splat-mosaic.md`), and its
placement is **computed, not typed**: `04_splats.sql` places each tile from
its row of `data/3dgs/georef.csv`
(`SplatID,File,EPSG,OFFSETX,OFFSETY,OFFSETZ,GROUNDZ,SCANS`, written whole by
`splat-mosaic.mjs`; `SCANS`, the scans that won a voxel in the tile, most
first and `;`-separated, is published as `scans` for display only): origin `(OFFSETX, OFFSETY)`, the tile's centre,
through PostGIS's UTM; heading the geodesic azimuth of grid north there;
scale UTM's 1/k; and `ground_z` = `GROUNDZ − OFFSETZ`, the capture's ground
as a local z, which the app draws on the map's ground. A tile stores
ellipsoidal heights (`OFFSETZ` 0), so its `ground_z` is its ground's
ellipsoidal height, which the mosaic estimates from its splats (the lowest
dense layer). Each capture is grounded on its own and nothing is computed
across captures, so neighbouring tiles whose grounds differ meet with a
step; `mosaic.json` reports them. No antenna height or DEM is used.

The tiles' frame is the delivered PLYs' **georeference**: a scan stores UTM
(E, N, h) as (E − offsetx, N − offsety, h − offsetz), x east and y north of
the grid, and the mosaic moves each into the zone by that offset alone (every
delivered scan is in UTM 51N), never through `poses.csv`, which is in a frame
of its own on the L2 Pro and K2 (the KZ0918 poses are turned 21.9° and 91.3° from
their files; the Lixel L3's are in the PLY's, relative to their `#OFFSET`
line, and its `metadata.oct` lidar is absolute UTM; `splat-align.mjs` reads
them, but only to fit them to RTK, and writes nothing in their frame). The header is trusted, not checked against the vertices: it
was verified on the KZ0918 scans by hand. (Where the align step runs, it does
check the vertices against RTK and the lidar, and moves them to the header's
frame; its `.align.json` says how far.) Scans in different zones are refused,
not reprojected. The splat load fails — never the trees, which are committed
before it runs — on a bad row; a loosened check is a spec change, like any
other.

One more constraint worth knowing before changing the schema: **the MVT feature
id must be an integer column**, which is why `trees.id` exists alongside the
text `tree_id`. Pointing `id_column` at a text column does not fail at startup —
every tile request returns HTTP 500 with `mvt_agg_transfn: Could not find column
… of integer type`, while `/catalog` and the TileJSON still look perfectly
healthy.
