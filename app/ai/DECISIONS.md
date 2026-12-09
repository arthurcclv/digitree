# DECISIONS

Append new decisions at the **top**. Each entry: what was decided, what it
rules out, and what would make us revisit it. A decision that is reversed gets a
new entry — the old one stays, marked superseded.

---

## 2026-12-10 — `ThreeLayer` keeps three's renderer at the canvas's size

**Decision.** (three.js host spec, *Renderer size*.) The base matches
`renderer.setSize(w, h, false)` to the canvas's `width` and `height`, at pixel
ratio 1, in `onAdd` and on every MapLibre `resize`, only when the size
changed and never for a zero-size canvas. three reads the canvas size once,
when the renderer is made. Measured in the browser at DPR 2: the renderer
held 1116 × 842 against a 2232 × 1572 buffer. Every frame Spark regenerated
its splats (every frame of a drag), it returned to the canvas through
`setRenderTarget(null)`, which set the viewport from that stale size, so the
splats drew into the bottom-left quarter and seemed to jump. Spark also sized
splats from the same size, for half the resolution. Every three.js layer
gets the fix; AO's own `setViewport` to the drawing buffer stays, now
redundant.

The canvas's size, not `gl.drawingBufferWidth/Height`: the two are equal
unless the browser allocates a smaller buffer than the canvas asks for, and
then `setSize` with the buffer's size would write it into `canvas.width` and
shrink MapLibre's canvas. The canvas's size is also the viewport MapLibre's
painter sets.

**Rules out.** Resizing inside `render` or `prerender`: `setSize` writes
`canvas.width`, which clears MapLibre's buffer even to the same value.
`setPixelRatio`: it calls `setSize` with the old size and shrank MapLibre's
canvas when tried in the browser. A per-layer `setViewport` in each pass.
Sizing to `gl.drawingBufferWidth/Height`, for the reason above.

**Revisit if** a three.js release re-reads the canvas size on its own, or
MapLibre changes the drawing buffer without a `resize` event.

---

## 2026-12-09 — Spark gets a `PerspectiveCamera`, so its LoD pixel limit applies

**Decision.** (Splat spec revision 23.) The splat layer hands Spark a
`THREE.PerspectiveCamera` whose matrices are set from `decomposeCamera` each
frame (projection, its inverse, view, view inverse); `updateProjectionMatrix`
is never called. Spark 2.4.0 computes its LoD `pixelScaleLimit` only for a
`PerspectiveCamera` or `OrthographicCamera`; with the plain `THREE.Camera`
it was 0, so far tiles were refined into sub-pixel splats that took budget
and pages from nearer detail, and `lodRenderScale` had no effect.

**Rules out.** A plain `THREE.Camera` for Spark.

**Revisit if** Spark reads the pixel limit from the projection matrix alone,
whatever the camera class; or if the browser measurement (revision 23, *In
the browser*) shows close-up views getting coarser.

---

## 2026-12-10 — The desktop splat pool is 512 pages, roots take 0.3 of it, and desktop draws twice Spark's budget

**Decision.** (Splat spec revision 22.) `SPLAT_DESKTOP_POOL_PAGES` goes from
128 to 512 pages: 1 GB on the GPU and 1 GB as a CPU copy, against 256 MB
each, so the 303–310 pages revision 21 measured the view asking for fit.
`SPLAT_ROOT_SHARE` goes from 0.5 to 0.3: `drawLimit` is 153 on desktop, 38
on other mobile and 28 on iOS, and on desktop 359 pages are left for
detail. `lodSplatScale` may be `null`, its new default, the platform scale:
`SPLAT_DESKTOP_BUDGET_SCALE` (2) on desktop, so Spark draws 5 M splats per
frame, and Spark's own 1 on mobile, which keeps its budget. The layer
resolves it with Spark's `isMobile()` and reports it as
`SplatStatus.platformScale`. Chosen by trying the values in the browser.
Supersedes the 2026-11-17 entry's 128-page pool and the 2026-11-30 entry's
half the pool.

**Rules out.** Holding the desktop pool to 256 MB; one budget scale for every
platform; a per-platform share (mobile takes 0.3 too, and draws fewer tiles).

**Revisit if** 1 GB each side is too much for the machines the app targets,
desktop frame rate drops at 5 M splats, or 0.3 hides too many far tiles in a
wide view. None of it is measured yet.

---

## 2026-12-10 — The splat loading indicator stays up through Spark's refinement, and shows the pool's shortfall

**Decision.** (Splat spec revision 21.) The indicator hides only once Spark's
LoD has settled (a fetch in flight, work queued for less than 1 s with no
fetch in flight, `lodDirty`, and a traversal running, `lastLod !==
currentLod`), not when the pool's wanted pages are in: measured
in the browser, the count read full 2–3 s before the picture stopped
changing, because each traversal (0.55–0.85 s at 2.5 M splats) draws only
from pages in when it began. It also shows `n requested`, every page Spark
asks for, when that is more than the pool holds (303–310 against 128): 100 %
means the pool is full, not that the view has all it asks for. The pool
stays at 128 pages. It also holds until `requested` has been unchanged for 3 s
(`SPLAT_REQUESTED_HOLD_MS`), on a timer the layer owns, as a margin past the
last change in what the view asks for. Queued work counts for 1 s only
(`SPLAT_QUEUE_GRACE_MS`) because Spark 2.4.0 leaves a chunk fetched into a
pool with no page to give queued until another fetch settles, which in a
still view may be never.

**Rules out.** Hiding on a full pool; blaming the 3 s `lodCleanupTimeoutMs`
(its one cleanup in the window changed no pixel); enlarging the pool for now.

**Revisit if** Spark's traversal gets fast enough that refinement is
invisible, or the pool is enlarged (then `requested` rarely shows).

---

## 2026-12-10 — The splat loading indicator counts the pager's pages for the view, shown raw

**Decision.** (Splat spec revision 20.) The viewport's loading indicator reads
Spark's pager: of the pages the view wants (`fetchPriority`, capped at the
pool's `maxPages`), how many are resident. It shows the percentage and
`resident/wanted` pages, as they are, so the percentage can step back while the
LoD tree unfolds and `wanted` grows.

**Rules out.** Counting captures (a paged capture counts as loaded before any
of its data arrives: `mesh.initialized` resolves at once in Spark 2.4.0);
counting bytes (needs the `.rad` header's chunk sizes, another layer of Spark
internals, for little gain over equal-sized chunks); holding the percentage
monotonic (it would disagree with the counts beside it).

**Revisit if** Spark documents a progress API for paged LoD, or an upgrade
changes `fetchPriority`, `maxPages` or `getSplatsChunk`, which the indicator
reads although they are not documented API.

---

## 2026-12-09 — The Spark tile skill leads; the splat layer follows it

**Decision.**
- What the splat layer learned about Spark's paged LoD, the tile server
  contract and which captures to load and draw is packaged as a Claude Code
  skill, `.claude/skills/spark-3dgs-tiles`, with templates (`residency.ts`,
  `spark-config.ts`, `splat-tiles.ts`) for other three.js or MapLibre clients.
- **Where the skill and this app disagree, the skill is the target** and the
  app is changed later to follow it, spec first as usual. Known gaps today:
  frustum-first load order and a frustum-filtered drawn set (the app ranks by
  distance only), and the skill's per-platform presets. (A `PerspectiveCamera`
  for Spark was a gap too; closed by the 2026-12-09 *Spark gets a
  `PerspectiveCamera`* entry.)
- **The skill stands alone: it never points into `app/`.** What it needs from
  this app is copied into it — `templates/maplibre-frame.ts` holds its own
  `decomposeCamera`, `trueMetreAxes` and `makeStretch`, and its measurements
  and defaults are stated in the skill, not cited from this app's specs. The
  app does not import the skill either; the two copies may drift, and the
  skill's is the target.
- The skill tests itself with `scripts/test.sh` (templates' vitest + `tsc`
  against its own pinned packages, `scripts/test/package.json`, installed on
  first run; and `check-server.sh` against a stub server).
- **The skill first decides its mode: a new integration, or fixing an existing
  one.** It judges from the request (existing files, a symptom, "fix / tune")
  and from the code (a grep for `@sparkjsdev/spark`, `SparkRenderer`,
  `paged: true`); when the two agree it states the mode and goes on, otherwise
  it asks. *New* runs intake → config → load order → implement → verify. *Fix*
  reads the implementation, measures (server check, console probe), audits it
  against the skill's rules with `file:line` evidence, presents the findings
  before editing, changes the code minimally in its own conventions, and
  re-measures; the host repo's rules (spec first, tests, docs) govern the edit.

**Rules out.** Editing the skill to match the app where they disagree. In fix
mode, asking for values the code already holds, and replacing existing code
wholesale with the templates.

**Revisit if** measuring the frustum rules or the camera in the app shows the
skill is wrong; then the skill changes, with the measurement.

---

## 2026-12-02 — `build-lod.sh`: no argument builds the stale trees, `--all` every tree; its files are the operator's

**Decision.** (`build-lod.md` revision 7, `build-3dgs-tiles.md` revision 2.)
- With no argument `build-lod.sh` builds the stale trees and prunes `lod/`
  (was `--all`); `--all` builds every tree (was `--all --force`); `--force`
  is gone. The everyday run is the short one.
- Every file it leaves in `lod/` belongs to the user who ran it, with their
  umask's mode: the container `chown`s what it wrote, and a run first hands
  over root-owned files from earlier versions in one container run. Before,
  Spark's tool ran as root and its 10,000-odd files could not be changed,
  nor deleted without `rm -f` or `sudo`.

**Rules out.** Running the container as the host user instead (its cached
compiler volume is root's, and cargo writes to it); keeping `--force` as an
alias.

**Revisit if** a habit of typing `--all` for a routine run proves costly —
it now rebuilds every tree, hours on the full data set.

---

## 2026-12-02 — `original/` decides which scans are served; one command brings everything in line

**Decision.**
- **`data/3dgs/original/` is the single control point** (`splat-mosaic.md`
  revision 5). The mosaic's scans are the clean files whose original folder
  exists; a clean file without one is left out, as if removed, instead of
  failing the run. Removing a scan is deleting its folder.
- **`scripts/build-3dgs-tiles.sh`** (`build-3dgs-tiles.md` revision 1) finds
  the scans to clean itself: new (no clean file) or changed (a file added,
  deleted, or with another SHA-256), against a source stamp,
  `clean/<scan>.source.json`, it writes after each clean. Size and mtime only
  decide whether to hash a file again; `--rehash` hashes them all. Then it
  runs the mosaic and `build-lod.sh` (the stale trees). It adds no processing.
- A clean file with no stamp is taken as current (`adopted`), so upgrading
  cleans nothing. A clean that did not finish leaves a `.source.pending`
  marker, so it is never taken as current.
- **One fingerprint, three tools.** The wrapper's source stamps, the
  mosaic's scan fingerprints and `build-lod.sh`'s tree stamps share
  `scripts/file-fingerprint.mjs` (streamed SHA-256, the hash reused while
  size and mtime match, atomic writes), and the wrapper and the mosaic share
  `scripts/scan-folders.mjs` for what counts as a scan. The node code of the
  two `.sh` tools lives in `.mjs` modules (`source-stamps.mjs`,
  `lod-stamp.mjs`), not in strings inside the scripts.

**Rules out.** Naming scans on the command line; the wrapper deleting the
clean files of a removed scan (they cannot be remade without the original);
detecting a change to a tool, which `--rebuild` covers.

**Revisit if** a scan needs a one-off `process-splat.sh` flag often enough to
belong on the wrapper's command line, or the originals stop being read-only
so that hashing on every size or mtime change becomes too slow.

---

## 2026-12-01 — The mosaic and the LoD trees rebuild only what changed

**Decision.**
- **The mosaic is incremental by default** (`splat-mosaic.md` revision 4).
  A tile depends only on the scans that reach it, so a run rebuilds the
  tiles a changed, added or removed scan reaches (or whose file is gone)
  and leaves every other tile untouched. `--full` forces a full run, and a
  run is full anyway with no usable previous `mosaic.json` or when its
  `settings` (revision, quality module, minimum tile size, ground
  constants) changed.
- **The guarantee is byte-identity with a full run**: tiles, `georef.csv`
  and `mosaic.json`. That is what makes it safe as the default, and what
  the tests check after every kind of change.
- **A scan's fingerprint** is its clean file's SHA-256, type, EPSG and
  offset. Size and mtime only gate the hash (unchanged size and mtime
  reuse the recorded hash), so a `process-splat.sh` re-run to the same bytes
  rebuilds nothing, and a changed file is never missed by trusting mtime
  alone. `mosaic.json` (revision 3) carries the fingerprints, each scan's
  tiles and each tile's `kept_by` and `bytes`; the tile header keeps
  revision 2, so the tiles themselves did not change.
- **Each LoD tree has a stamp** (`build-lod.md` revision 6) of its tile's
  size, mtime and hash and the tool's tag and method; `--all` builds only
  stale trees, `--all --force` all of them, and `--adopt` stamps trees
  built before, once, rather than rebuilding them all.

**Rules out.** Keeping the per-tile buckets or a per-voxel candidate table
between runs (disk the size of the clean scans again); trusting mtimes
alone (copies to the tile server need not keep them); incremental
`process-splat.sh`, which is already one scan at a time.

**Revisit if** a run spends most of its time reading unchanged scans for
one of their tiles (then index each scan by tile), or if a tile ever
depends on anything beyond its own scans (neighbour smoothing, a shared
ground), which would widen the tiles a change reaches.

---

## 2026-12-01 — A clicked tile names its scans; infra publishes them

**Decision.**
- **A click on the map, with the splats on, names the tile under it and
  the scans it was built from** in the Gaussian splats panel. The splat
  mount gains `probe(lng, lat)`, synchronous, tested against the captures
  the layer already knows (splat spec revision 19, *Picking a tile*).
- **infra publishes the scan list**: `georef.csv` gains `SCANS` (the
  tile's `won_by` keys, most voxels first, ties by name), the `splats`
  table a `scans` text column, Martin a `scans` property; `splatOf` reads
  it (`splat-mosaic.md` revision 3). `mosaic.json` stays a report, not a
  published interface.
- **The pick is a ground-point test**: the click's `lngLat` against each
  capture's `captureSizeM` square, turned and scaled as infra placed it.
  `captureSizeM` (100) is a descriptor field, a dataset fact.
  The inverse lives beside the forward: `captureLocal` in `frame.ts`
  undoes `placeCapture`, so the pick and the drawing cannot disagree, and
  the edge tie-break measures true metres.
- **`useMapEngine` takes its callbacks as one object**
  (`MapEngineCallbacks`), not positionally: the splat probe was the
  fourth, and a fifth would only lengthen the list.
- The loader requires the new eight-column header; a `georef.csv` from
  before needs the mosaic re-run (its tiles come out byte-identical).

**Rules out.** The app reading `/3dgs/mosaic.json` (a second reading of
the dataset, and nothing for a hand-written `georef.csv`); picking the
splat under the cursor (a GPU or ray pick against Spark): on a pitched
view a click on a tall surface names the tile under the ground point
behind it.

**Revisit if** captures stop being squares of one size, or if clicking
tall surfaces needs to name the tile they belong to.

---

## 2026-11-30 — A scan has a type, and merged scans win whole voxel columns

**Decision.**
- **Every scan in the mosaic declares a `type`** in its
  `process_splat_config.json`: `aerial`, `ground` or `merged` (aerial and
  ground already combined into one scan). The mosaic requires it of every
  scan and fails, naming the scan, before reading any splat; there is no
  default. `process-splat.sh` checks the value but does nothing with it.
  `splat-mosaic.md` revision 2, `process-splat.md` revision 18.
- **A 1 m voxel column holding any merged scan's splat takes merged scans
  only**, at every height: aerial and ground splats in it are dropped
  whatever their quality, and a voxel there with no merged splat is left
  empty. Columns without a merged splat choose by quality, aerial and
  ground alike, as before. The quality module is not told the types.
- **Why.** A merged scan's facades and roofs come from one alignment.
  Letting a drone or ground scan win single voxels inside its footprint
  stitches two alignments together at a 1 m pitch, and the steps show
  (`splat-mosaic.md`, *Known effect*). Doing it by column, not by voxel,
  also keeps a drone roof or a ground scan's overhang from being drawn
  over or under the merged surface. The type is required rather than
  defaulted because a merged scan left untagged would silently compete as
  ground.
- The delivered `*_aerial` scans are `aerial`; every other scan is `merged`.

**Rules out.** Ranking merged scans by quality bonus (a voxel could still
go to another scan); filling the gaps a merged column leaves above or below
its splats with aerial or ground splats; reading the type from the PLY's
`comment source`, which names the scanner, not how the scan was assembled.

**Revisit if** merged columns leave visible holes where a drone scan
reaches higher than the merged one (`excluded_voxels` in `mosaic.json`
says how much is dropped); or if ground scans that are not merged come
back and need their own precedence over aerial.

---

## 2026-11-30 — Only the nearest loaded splat captures are drawn, half the page pool's worth

> **Superseded in part** by "The desktop splat pool is 512 pages, roots take
> 0.3 of it" (2026-12-10): the share is 0.3, not half.

**Decision.**
- **Of the loaded captures, only the `drawLimit` nearest the view are drawn**
  (`mesh.visible = true`); the rest stay loaded, in the scene, hidden.
  `drawLimit` is half Spark's page pool, from the renderer's
  `maxPagedSplats` and `SPLAT_ROOT_SHARE` (0.5): 64 on desktop, 48 on iOS.
  Distance is from the view's centre, as loading's is. The set is recomputed
  on every plan and after every load. Splat spec revision 18.
- **Why.** Spark 2.4.0 culls no mesh by frustum or distance, puts every drawn
  paged mesh's root chunk first in its fetch order, and never frees a page
  in the first `maxPages` of that order. So every drawn tile pins a root
  page. Against the remote stack's 95 tiles, 95 of the desktop pool's 128
  pages were roots and detail stopped at 33. Hidden, a mesh's pages return
  to the pool after `lodCleanupTimeoutMs` (3 s), which doubles as the
  hysteresis.
- **Measured after** (same Playwright run, home view): 64 roots and 64 detail
  pages, against 95 and 33; the zoom to z19 fetched 11 chunks, against 6.
  The home view looks the same but for a few far tiles at its edge.

**Rules out.** Drawing every loaded tile, which leaves detail whatever the
roots do not take and breaks outright past 128 tiles. A radius instead of a
count: 100 m tiles put about 78 within 500 m, so a radius bounds nothing as
the mosaic grows.

**Revisit if** Spark gains mesh culling or evicts roots of distant meshes; if
an overview of the whole mosaic must show every tile; or if half the pool
proves too little detail up close (then a larger pool, measured at 161
detail pages with 256, or a smaller `SPLAT_ROOT_SHARE`). Measuring from the
camera's ground point instead of the view's centre was considered and left
open.

---

## 2026-11-17 — Spark's sort order and edge foveation are viewer settings, applied with the camera still

**Decision.**
- **`SplatSettings` gains `sortRadial` and `coneFoveate`** (the panel's
  "Radial sort" and "Edge detail"), each `SparkRenderer`'s field of the same
  name, defaulting to Spark's own values (`SPARK_SORT_RADIAL`,
  `SPARK_CONE_FOVEATE`: `true`, `0.4`), so the image is unchanged until they
  are moved. Splat spec revision 17.
- **A change shows without moving the camera.** Spark re-sorts only when the
  view or its splats change, and redoes the LoD only when `lodDirty` is set.
  So on a change the layer writes two more of Spark's public fields: it
  resets `sortedCenter` to −∞ (Spark's initial value, so the next frame
  re-sorts) for `sortRadial`, and sets `lodDirty = true` for `coneFoveate`,
  then requests that frame.

**Rules out.** Waiting for the next camera move to show the change (the
panel would look broken); nudging the camera or re-creating the renderer to
force the work; exposing `coneFov0`, `coneFov` or `behindFoveate` (they stay
Spark's).

**Costs.** The layer now relies on what `sortedCenter` and `lodDirty` mean
inside Spark, not only on its constructor options. Both are public, and were
checked in the 2.4.0 package (`spark.module.js`, the `viewChanged` test
against `sortedCenter`), but they are Spark's internals by intent. This
extends the 2026-10-30 entry's list of what the layer relies on.

**Revisit when** Spark is bumped past 2.4.0: re-check that `sortedCenter` and
`lodDirty` still exist and still trigger a re-sort and a re-LoD (the browser
check in `WORKFLOWS.md`, *Checking the Gaussian splats*), or, if Spark gains
a public way to request either, use that instead.

---

## 2026-11-17 — Spark's page pool holds float32 centres, in 128 pages on desktop

> **Superseded in part** by "The desktop splat pool is 512 pages, roots take
> 0.3 of it" (2026-12-10): the desktop pool is 512 pages, 1 GB each side.

**Decision.**
- **`SparkRenderer` is made with `pagedExtSplats: true`**, so the page pool
  holds `ExtSplats` (32 B, float32 centres) instead of `PackedSplats` (16 B,
  float16). float16 rounds a tile's centres by 3–6 cm at its ±50 m extent
  and its ellipsoidal heights, and up close that showed as striping.
- **The desktop pool is 128 pages** (`SPLAT_DESKTOP_POOL_PAGES`), half
  Spark's default, so it still holds 256 MB on the GPU and 256 MB on the
  CPU. This supersedes the 2026-10-23 entry's "rules out a 128-page pool".
- **Mobile keeps Spark's page counts** (96 iOS, 128 other), so its pool's
  memory doubles. Halved, iOS would have 48 pages, fewer than the mosaic's
  64 root pages.

**Rules out.** Doubling desktop memory to keep 256 pages (+0.5 GB on each
side); turning `pagedExtSplats` on per platform; `extSplats` on the meshes,
which Spark ignores for a paged mesh.

**Costs.** With the mosaic's 64 root pages, desktop has 64 pages for detail
instead of 192: distant tiles may be coarser, and pages refetch more while
moving (19 against 11 chunks a second with two captures). Not yet measured
with the mosaic (splat spec, *Open items* 1).

**Revisit when** the mosaic measurement shows desktop starving: go back to
256 pages at 512 MB a side, or make tiles larger.

---

## 2026-11-10 — infra publishes PostGIS on `${POSTGIS_PORT:-5432}`

**Decision.**
- **`POSTGIS_PORT` moves the db's host port**, as `MARTIN_PORT` and
  `FILES_PORT` do for theirs, for a machine whose `:5432` is taken (a local
  Postgres). Only the host side moves: Postgres still listens on 5432 in its
  container, and it stays bound to `127.0.0.1`.
- **Nothing in the stack follows it.** Martin connects at `db:5432` on the
  compose network (`martin.yaml`), and `load.sh` and `test/run.sh` run psql
  through `docker compose exec`. Only clients on the host (psql, QGIS) use
  the published port, so there is no app-side variable to match, unlike
  `VITE_TILES_URL` / `VITE_FILES_URL`.

**Rules out.** Moving the in-container port, binding beyond `127.0.0.1`, and
making the credentials configurable. It is still a development fixture.

**Revisit when** a script on the host needs the database directly. That
script then reads `POSTGIS_PORT` too, or the port goes into a shared `.env`.

---

## 2026-11-07 — the app fetches Martin and `files` directly; no proxy

**Decision.** The `/tiles` and `/files` Vite proxies are removed, with
`src/lib/tiles/proxy.ts` and `specs/proxy.md`. The browser fetches Martin and
infra's `files` cross-origin, at the build-time origins `VITE_TILES_URL`
(default `http://localhost:3000`) and `VITE_FILES_URL` (default
`http://localhost:3080`). `src/sources.ts` builds every tile and file URL from
them; `originOf` (`src/lib/tiles/origin.ts`) checks them by the proxy's old
rules, in `sources.ts` and at `vite` startup. `src/lib/tiles/specs/origins.md`.
Supersedes "the tile proxy's target is a setting, `TILES_PROXY_TARGET`"
(2026-10-12) and the `/files` proxy in *Gaussian splats with Spark*.

**Why.** Both servers send CORS headers since infra's network access
(2026-11-06), so the proxies only cost: a Node hop on HTTP/1.1 in front of
every tile and chunk, one origin's six connections shared by tiles and
chunks, no way to use `files`' HTTP/2 listener, and a `dist/` that only
`vite` could serve.

**Rules out.** Runtime configuration (a `config.json` fetched at startup):
one build now serves one set of server addresses. Relative tile URLs. An app
served over HTTPS while Martin has no TLS (mixed content).

**Note.** The splat concurrency numbers (*splat captures plan on `moveend`*)
are unchanged. Their "revisit if `/files` is served from its own origin" is
now met, but raising them is its own measured change.

**Revisit if** one `dist/` must serve several hosts (move to runtime config),
or the app must be served over HTTPS (Martin needs TLS or a proxy again).

---

## 2026-11-06 — `files` serves HTTP/2 over operator-supplied TLS, beside plain HTTP

**Decision.** infra's `files` service gains a second listener: HTTPS with
HTTP/2 on 443, published on `FILES_TLS_PORT` (default 3443) at
`PUBLISH_ADDR`. It is on when the operator puts `cert.pem` and `key.pem` in
`FILES_TLS_DIR` (default `infra/tls/`). With neither, `files` serves plain
HTTP only, as before; with one, it refuses to start. Both listeners include
one `files-locations.conf`, so they serve the same paths, byte ranges,
ETags and CORS headers. The plain listener on 3080 is unchanged: no redirect
and no `h2c`. `infra/specs/files-http2.md`.

**Why.** A view's `.radc` chunks are many fetches to one origin, and HTTP/1.1
caps a browser at six connections per origin. HTTP/2 multiplexes them.
Browsers speak HTTP/2 only over TLS. This also lets an HTTPS frontend call
`files` directly (no mixed content).

**Rules out.** A self-signed certificate made by `load.sh` (every browser
must click through it, and a cross-origin `fetch` fails until it does).
`h2c` (no browser uses it). HTTPS only (it would move the app's proxy and the
existing clients). HTTP/3 for now: on a wired LAN it gains little over
HTTP/2 and can be slower for large files (no `sendfile`, userspace QUIC). It
also needs UDP publishing and an nginx built with QUIC.

**Note.** The app is unchanged: its `/files` proxy still talks HTTP/1.1 to
`:3080`, and the browser still reaches `/files` over the app's own origin.
So the "revisit if `/files` is served over HTTP/2" condition in *splat
captures plan on `moveend`* (below) is **not yet met** for the app. It is met
only for a frontend that fetches from `https://<host>:3443` directly.

**Revisit if** clients sit on lossy links (Wi-Fi across sites, WAN), where
HTTP/3 would pay. Also if Martin needs HTTPS too, or the app moves to
fetching `files` directly.

## 2026-11-06 — splat captures plan on `moveend`, load nearest the current view, three at a time

**Decision.** The splat layer plans its tiles on `moveend`, through a new
optional `ThreeLayer` hook, `viewMoved`, as well as on the coalesced `idle`.
`Residency.next` picks the queued capture nearest the *current* view, not
the next in the order found. Up to `SPLAT_LOAD_CONCURRENCY` (3) captures
load at once, and `SplatStatus.loading` becomes a list of ids. Spark's
renderer gets `numLodFetchers: SPLAT_LOD_FETCHERS` (4), up from Spark's 3.
A capture still loading when a settled view puts it past `SPLAT_KEEP_M` is
discarded when it finishes, not added, and nothing reports status after
`dispose`: with three loads in flight, both cases are no longer rare.
`src/layers/splat/specs/spec.md` revision 15. Supersedes "captures load one
at a time, nearest first" (*Gaussian splats with Spark*, below).

**Why.** After a move, the captures in view loaded late. `idle` waits for
every source's tiles, so nothing was looked up until the basemap had
finished. The queue kept the order found, so the captures under the camera
waited behind those queued for the old view. One load at a time made the
64-tile mosaic 64 header round trips in a row. And three fetchers streamed
chunk files slowly, with the old view's still in flight.

**Rules out.** Planning during a move (the camera's path is not where it
stops); cancelling Spark's in-flight chunk fetches (Spark has no API for
it); more than 4 fetchers or 3 loads while `/files` and `/tiles` share one
HTTP/1.1 origin, which browsers cap at 6 connections.

**Revisit if** `/files` is served over HTTP/2 or from its own origin (then
both numbers can rise), or the browser measurement in revision 15 shows
the headers or chunks still queueing.

## 2026-11-06 — a splat scan keeps only its largest connected body, first

**Decision.** `process-splat.sh` gains footprint pruning as its first cut,
right after align: every Gaussian goes in a 1 m voxel (`--footprint-cell`,
`footprint_cell`), occupied voxels that share a face, an edge or a corner
(26-connectivity) form groups, and only the group with the most voxels is
kept — ties to the most Gaussians, then to the lowest voxel in the file's
coordinates. A config's `skip` may name `footprint`.
`infra/specs/process-splat.md` revision 17.

**Why.** The density and size cuts measure a capture against itself, and a
detached island dense enough passes them and skews the statistics they take.
Pruning by shape removes it whatever its density, and doing it first means
the typical density and size are those of the capture's own body. Voxels,
not Gaussians, pick the group: a small dense clump can outnumber a long
sparse street, but a footprint is where the capture spreads. 26-connectivity
keeps thin slanted surfaces (railings, cables, roofs) in one piece where
face links would break them into steps. It runs after align, not before:
the align step reads `point_cloud.ply` and its header from the scan folder,
and the correction is rigid and small.

**Rules out.** Keeping more than one group (say every group over a share of
the largest); splat-transform's own `-C`; pruning before align.

**Revisit if** a delivered scan is legitimately in disjoint parts often
enough that skipping `footprint` per scan becomes a chore, or a capture's
main body breaks into pieces at 1 m.

---

## 2026-11-06 — infra can publish Martin and `files` on the network, opt-in

**Decision.** `PUBLISH_ADDR` (default `127.0.0.1`) is the host address
Compose publishes Martin and `files` on; `db` stays on `127.0.0.1` always.
`files.conf` sends `Access-Control-Allow-Origin: *`, exposes the range
headers and answers the `Range` preflight, whatever `PUBLISH_ADDR` is.
Martin's CORS stays its default (any origin), pinned by `test/martin.sh`.
`infra/specs/network-access.md`. Partly reverses infra's "development
fixture, ports on `127.0.0.1`, no deployment story", which no earlier entry
records (it was stated only in `infra/CLAUDE.md`, now revised): a deploy may
now opt in to serving other machines.

**Why.** A frontend hosted on another machine wants the splats from infra
directly, at `192.168.81.32:3001` and `:3080`. With both on `127.0.0.1` it
could only go through the app's `:4173` proxy, or rebuild that proxy in its
own server. `files` sent no CORS headers, so even reachable, a browser on
another origin could not read a `.rad`. Opt-in keeps every development
machine as closed as before.

**Rules out.** Publishing `db`; an echoed or allow-listed origin for `files`
(the files are public and fetched without credentials); authentication, TLS
or rate limiting in infra; a separate address per service.

**Revisit if** the host faces anything but a trusted LAN, a client needs
credentials, or an HTTPS frontend needs TLS on infra itself.

---

## 2026-11-06 — a splat scan's config skips steps; no rule by scanner source

**Decision.** A scan's `process_splat_config.json` may hold `skip`, naming
any of `density`, `size` and `floaters`; those steps do not run on the scan
(`density` only with `size`, whose limit the density step measures). The
aerial rule is removed: `process-splat.sh` no longer reads the PLY's
`comment source`, and a `Drone` capture is cut like any other unless its
config skips the cuts. Each `*_ariel` drone scan's config skips `density`
and `size`, so it is cleaned as before; each `KY*`/`KZ*` scan's skips all
three. `infra/specs/process-splat.md` revision 16. Supersedes "an aerial
splat capture skips the density and size cuts" (2026-11-03).

**Why.** A skip says what it means. A threshold set to remove nothing still
runs the step, and the floater pass cannot be set to keep everything at
all: splat-transform refuses a voxel size of 0, and an opacity cutoff of 0
still voxelises the whole capture. With skips available per scan, a rule
keyed on the scanner source is a second mechanism for the same choice, and
one that decides for every capture of that source at once; one mechanism,
recorded beside each scan, replaces it.

**Rules out.** Skipping a step by an out-of-range threshold; a `--skip`
flag (a scan's skips live beside it); treating a capture differently for
its `comment source` in `process-splat.sh`.

**Revisit if** many scans of one source all need the same skips and their
configs start to drift — then a default per source, with the config still
winning.

---

## 2026-11-06 — a splat scan's own cut settings live in its folder

> **Superseded in part** by "a splat scan's config skips steps; no rule by
> scanner source" (2026-11-06): there is no aerial capture any more; a drone
> scan's density and size settings apply unless its config skips the cuts.

**Decision.** `process-splat.sh` reads an optional
`original/<scan>/process_splat_config.json` (`version` 1; any of `cell`,
`min_density`, `max_scale`, `scale_ratio`, `floaters`; a free `note`). Each
setting comes from its flag, else the config, else the default. The file is
checked whole and strictly before anything runs: an unknown key, a wrong
type or a value the flag would refuse fails the scan, even when a flag
overrides that key. It is the one file an operator adds to `original/`,
which no tool writes. `infra/specs/process-splat.md` revision 15. Partly
supersedes "an aerial splat capture skips the density and size cuts"
(2026-11-03), which ruled out per-aerial-capture cut settings: a config's
`floaters` now applies to an aerial capture, though its density and size
settings still have no effect.

**Why.** The defaults suit most scans, but a scan that needs other values
had them only in whoever ran it, and a re-run, or the next person's, lost
them. Beside the scan they travel with it and are reproducible, and the
command stays the same for every scan. Strictness is because a lenient
reader fails silently: a misspelt `min_densty` would cut the scan with the
default and say nothing.

**Rules out.** A central settings file for all scans (keyed by scan name,
it drifts from the folders); a config written by any tool; lenient parsing
(ignored unknown keys, numbers as strings); a config overriding a flag.

**Revisit if** the settings need to differ by more than a scan (per tile,
per region), or a second tool wants per-scan settings — then a shared format
and reader, not a second file.

---

## 2026-11-06 — infra's Martin image is pinned to an exact version

**Decision.** `infra/docker-compose.yml` runs `ghcr.io/maplibre/martin:1.16.1`
instead of `:latest`. `infra/test/martin.sh` checks that the pinned image,
given the real `martin.yaml`, connects to the loaded database and publishes
`trees` and `splats`. (Martin's tags have no `v` prefix: `v1.16.1` does not
exist on GHCR.)

**Why.** With `:latest`, a new Martin arrives on any fresh pull, and nobody
chooses it or checks it. Martin's config format and its
database discovery change between releases, and a Martin that fails to start
shows in the app only as a proxy error on `/tiles`. 1.16.1 is what `:latest`
pointed to when this was pinned (the same image digest), so nothing changes
today. The pin did not cause or fix the startup failure that prompted it: one
Martin container could not reach `db` while every container created
afterwards could. The cause was not found, and recreating the container
cleared it.

**Rules out.** Floating tags (`latest`, `1`, `1.16`) for Martin.

**Revisit if** a Martin release is wanted. Change the tag and run
`./test/martin.sh`.

---

## 2026-11-03 — an aerial splat capture skips the density and size cuts

> **Superseded** by "a splat scan's config skips steps; no rule by scanner
> source" (2026-11-06): no capture skips a step for its source; each drone
> scan's `process_splat_config.json` skips the two cuts instead. Earlier,
> in part, by "a splat scan's own cut settings live in its folder"
> (2026-11-06): a config's `floaters` applied to an aerial capture.

**Decision.** `process-splat.sh` treats a `point_cloud.ply` whose `comment
source` is in its `aerial_sources` (today `Drone`) as aerial, and runs only
the floater pass on it. Every other capture is cleaned as before.
`infra/specs/process-splat.md` revision 14. Partly supersedes the entry
below, which ruled out a rule per scanner source.

**Why.** Both cuts measure a capture against a ground scan's expectations.
On the drone capture they removed 5.1% even with the relative size limit;
what they removed was roof edges and ground between buildings, not
outliers. The operator chose to keep it whole rather than tune its cuts.

**Rules out.** Detecting aerial captures by their Gaussians' sizes or
extent; per-aerial-capture cut settings.

**Revisit if** a drone capture arrives with real sky floaters or blobs the
floater pass misses, or an aerial source other than `Drone` is delivered
(add it to `aerial_sources`).

---

## 2026-11-03 — the splat size cut follows the capture's typical size

> **Superseded in part** by "an aerial splat capture skips the density and
> size cuts" (2026-11-03): an aerial capture is no longer size-cut at all,
> so a rule per scanner source is no longer ruled out. Every other capture
> keeps this limit.

**Decision.** `process-splat.sh` keeps a Gaussian when every axis is at most
`max(--max-scale, --scale-ratio × typical size)`, the typical size being the
median largest axis of what the density cut kept. `--max-scale` (0.25 m)
becomes the floor; `--scale-ratio` defaults to 4.
`infra/specs/process-splat.md` revision 13.

**Why.** The fixed 0.25 m removed 38.9% of the drone capture
(`air_force_headquarter_ariel`, typical size 0.198 m), against 2–3% of the
ground scans (0.011–0.037 m): it was cutting the drone capture's body, not
its outliers. A limit relative to the capture, like the density cut's, needs
no setting per scanner or per flight; the floor leaves every ground scan
exactly as it was.

**Rules out.** A limit per scanner source; a percentile cut (it removes a
share of even a clean capture); a ratio without the floor (4 × 0.011 m would
cut the L2 Pro scans at 0.04 m).

**Revisit if** a capture mixes ground and aerial imagery in one PLY, so its
median sits between the two, or if the mosaic's choice starts preferring the
drone's larger splats over a ground scan's.

---

## 2026-11-03 — splat-align reads each scanner through its own module

**Decision.** What a scanner delivers is read by one module per scanner in
`infra/scripts/scanners/` (`l2pro.mjs`, `k2.mjs`, `lixel-l3.mjs`, sharing
`xgrids.mjs`), behind a fixed interface (`name`, `sources`, `files`,
`read(dir)` → gnss, poses, lever arm, `lidar(pick)` in the poses' frame). The
module is chosen by the PLY's `comment source`; a source with no module (the
drone capture) is skipped, not refused. `splat-align.mjs` keeps the fit and
knows no scanner by name, and decides its own skips (exit 5) — after
checking the PLY's header, so a broken PLY is refused whatever its source.
`infra/specs/scanners.md` revision 2, `splat-align.md` revision 5,
`process-splat.md` revision 12.

**Why.** Supporting the L3 (2026-11-02) put L3 branches in the generic code;
a next scanner would have added more. The header names the scanner, which
the files present do not reliably do: two scanners can deliver one file name
in different frames. K2 has its own module, though it reads as the L2 Pro
does, so either can change alone.

**Rules out.** Choosing the module by the files present, or by an override
file in `original/`; per-scanner RTK or ICP thresholds (one rule for all, for
now); swapping the registry by an environment variable.

**Revisit if** a scanner's PLY carries no `comment source`, or one source
covers two deliveries that must be read differently.

---

## 2026-11-02 — splat-align reads the Lixel L3: its lidar placed by the poses' `#OFFSET`

**Decision.** `splat-align.mjs` accepts a scan's lidar metadata as
`metadata.oct` (Potree 2.1, the L3's) as well as `metadata.json` (Potree 2.0,
the L2 Pro's and K2's), exactly one of them (*superseded in part*
2026-11-03: the scanner module, chosen by the PLY's `comment source`, now
names the one file read, and a stray other is ignored). The L3's lidar is absolute UTM; it is
carried into the poses' frame by subtracting the `#OFFSET` line of the L3's
`poses.csv`, whose other `#` lines are skipped. `octree.bin` is no longer read
whole: the sampled records are read by offset, drawn by a sparse shuffle that
draws exactly what revision 2's did. `infra/specs/splat-align.md` revision 3,
`process-splat.md` revision 11. First scan: KZ1012-142213, `corrected`
0.283 m.

**Why.** The L3's `octree.bin` is 9 GB, past `readFile`'s 2 GB, and an index
array of its 450M records would be 1.8 GB. The `#OFFSET` line, not
`metadata.oct`'s `shift` (equal on KZ1012-142213), is subtracted: it names the
frame the points must end in. Keeping the draws lets every L2 Pro and K2 scan's
`.align.json` stay byte-identical.

**Rules out.** Reading `hierarchy.bin` or the Potree tree; converting the
L3's lidar through anything but that offset; reading `map_config.json`'s
`epsg`/`offset_xyz` (KZ1012-142213's say EPSG:3826, though its PLY is 32651 —
only the lever arm is read).

**Revisit if** an L3 delivery's `poses.csv` has no `#OFFSET`, or its lidar is
not absolute; or if 0.10 m RTK p95 proves wrong for the L3 (KZ1012-142213 sits
at 0.095 m, with 23% of its fixes RTK-fixed).

---

## 2026-10-30 — Spark moves to 2.4.0, the app and infra's `build-lod` together

**Decision.** `@sparkjsdev/spark` is pinned exactly at `2.4.0` (was
`2.3.1`), and `infra/scripts/build-lod.sh` builds Spark's `build-lod` at tag
`v2.4.0`, so the `.rad` writer and reader stay one version. Every tile's tree
is rebuilt (`./scripts/build-lod.sh --all`). Splat spec revision 14,
`infra/specs/build-lod.md` revision 5.

**Why.** 2.4.0 re-sorts less when the LoD changes (less stutter while chunks
stream), draws long thin splats at the right width, ignores a pending sort's
errors after `SparkRenderer.dispose()`, replaces a crashed worker instead of
reusing it, and stops retrying a failed LoD tree every frame. Everything the
layer relies on — its options, `defaultSplatTarget()`, the page pool and
cleanup defaults — is unchanged, checked against the package.

**Rules out.** Nothing new. `covSplats` still throws on a paged mesh in
2.4.0, so the per-axis stretch stays a world modifier (2026-10-22's
*Revisit if* is not met).

**Revisit if** a later Spark changes the RAD format or the paged API; the
two pins move together.

---

## 2026-10-30 — Splat tiles: a viewer choice between own ground and one shared ground

**Decision.** `SplatSettings.snapToGround` (default `true`, the panel's
"Snap tiles to ground") chooses how far each tile is lowered: by its own
`ground_z` (revision 12's placement), or all by one height,
`SplatSource.sharedGroundZ` (25.85, the median of the delivered tiles'
`GROUNDZ`). The shared height is a descriptor field in `src/sources.ts`, not
something infra publishes or the layer computes.

**Why.** Own grounds put every tile on the map but leave steps at tile edges;
one ground removes the steps but leaves each tile up to ~0.8 m off the map.
Which is worse depends on what is being looked at.

**Rules out.** Computing the shared height from the loaded tiles (it would
move as tiles stream in), and a per-tile choice.

**Revisit if** infra publishes a smooth ground field or a DEM, which would
remove both the steps and the offsets.

---

## 2026-10-30 — `load.sh` restarts the `files` service on every load

**Decision.** `infra/load.sh` runs `docker compose restart files` after the
load, beside the Martin restart it already did. Every `./load.sh` now
restarts both.

**Why.** On Docker Desktop for Mac, a running nginx container kept serving
the `tiles/` and `lod/` bind mounts as they were before `splat-mosaic.mjs`
and `build-lod.sh` renamed new files in. The fresh `ground_z` from the load
then placed a stale LoD tree, and the capture drew 25 m under the map. A
restart remounts the folders. It costs a second or two, and the service
holds no state.

**Rules out.** Leaving the `files` service running across loads. Also rules
out serving `data/3dgs/` through anything that keeps its own copy of it.

**Revisit if** the restart stops being enough, which would mean the stale
mount is not the cause. Also revisit if the bind mounts are replaced, for
example by copying the files into the image, or if Docker Desktop fixes the
stale bind mount.

---

## 2026-10-30 — The home view moves to Da'an, facing north, at z17.36

**Decision.** `PLACE.home` is `[121.539873, 25.039784]` (6 decimals, ~0.1 m),
z17.36, pitch 66, bearing 0, named `daan` / "Da'an" / "大安 · Taipei". It was the Xinyi view
(`[121.5608, 25.0345]`, z15.4, bearing −28). Only `src/place.ts` changes;
`src/lib/place/specs/spec.md` records the new value.

**Why.** Asked for: the app should open on this block in Da'an, on Jianguo
S Rd just south of Zhongxiao E Rd, north up, at z17.36.

**Rules out.** Keeping Taipei 101 in the opening frame.

**Revisit if** the area of interest moves again, or several start views are
wanted (a picker over `Viewpoint`s rather than one `home`).

---

## 2026-10-29 — The splat captures become a mosaic: 100 m tiles, the best scan per 1 m voxel

**Decision.**
- **One mosaic replaces the per-scan captures.** `infra/scripts/splat-mosaic.mjs`
  moves every cleaned scan into its UTM zone by its PLY header's offset (a
  translation: every delivered scan is x east, y north of the grid, in UTM
  51N), heights left ellipsoidal, as RTK gave them. It cuts the
  area into **100 m × 100 m tiles** on a grid fixed in the zone, and in each
  **1 m voxel** keeps the splats of the one scan of best quality there and
  drops every other scan's. Each tile is a capture to the loader and the app.
  `infra/specs/splat-mosaic.md`.
- **Each tile is grounded on its own** (revised 2026-10-30, before the
  mosaic landed). A tile stores ellipsoidal heights (`offsetz` 0) and
  records its ground: the lowest 0.1 m height bin holding at least a fifth
  of the peak bin's splats, its median. `georef.csv` gains `GROUNDZ`, the
  published `altitude_m` becomes `ground_z` (`GROUNDZ − OFFSETZ`, the
  ground's local z, `double precision`), and the app draws that z on the
  map's ground. The datum groups and `splats_datum_gap_m` are removed.
  `mosaic.json` reports each tile's ground and the steps between
  neighbours. A tile left with fewer than **10,000 splats** is dropped: on
  the delivered scans those were 11 fringe tiles of 3–517 splats whose
  grounds came out up to 97 m, against 25,588 for the next smallest.
  Steps up to **1 m** between neighbours are accepted as the ground's own
  slope; the antenna-height comparison is recorded, not a gate, since the
  scans' antennas are not all at one height.
- **Which scan is best is a module of its own**, `voxel-quality.mjs`, behind
  a seam (`name`, `version`, `score`, `choose`) the mosaic knows nothing
  else about. Method 1, `coverage-sharpness`: the fraction of the voxel's
  0.25 m sub-cells its opaque splats fill, times the inverse of their median
  largest axis; within 10% of the best, the denser scan.
  `infra/specs/voxel-quality.md`.
- **PLY end to end, no SPZ.** `process-splat.sh` writes `clean/<scan>.ply`,
  the mosaic writes `tiles/<tile>.ply`, and `build-lod.sh` builds each
  tree from the `.ply` directly (Spark's `build-lod` reads PLY).
- **Header placement only.** The control-point fit, `splats_placement`,
  `control_points.csv`, `control-points.mjs`, `georef.mjs` and
  `scan-csv.mjs` are removed; the mosaic writes `georef.csv`, one row per
  tile. `rms_m` and `points` leave the `splats` table.
- **`SPLAT_MAX_CAPTURES` is 256**, from 16, so every tile (at most 64 for
  the delivered scans) loads. Splat spec revision 12.

**Why.** Where scans overlapped, every surface was drawn once per scan, one
through the other, and the scans' misalignment showed as doubled walls and
kerbs. Choosing one scan per voxel draws each surface once. 1 m voxels are
fine enough to follow a building's edge, and coarse enough to hold tens of
splats to judge by. 100 m tiles keep a tile's tree small while keeping the
tile count (and so the root pages Spark holds) at most 64. The choice uses
the splats alone, by design: the same rule then works for any scan, however
it was captured. SPZ existed only for the browser, which now reads LoD trees
built from the PLY, so it only lost precision. A tile has no control points,
and the header placement already agreed with the fit to under 5 mm, so the
fit had no job left. One datum for the whole mosaic would put only the
ground near its median height on the map's ground, and a city's ground
spans tens to hundreds of metres; even the delivered scans' ground lay
1.4–1.7 m below the map's, since the median `offsetz` is the antennas'
height. Grounding each tile on its own fits it to the trees and buildings,
which stand on 0. The lowest dense layer, not the lowest splats, because
3DGS grows sparse layers below the ground (reflections in puddles and
glass) that a low percentile lands in.

**Rules out.**
- Blending scans within a voxel; using poses, RTK quality or the camera path
  in the choice.
- Per-scan captures drawn one through another.
- Scans in different UTM zones, or without a PLY georeference, in the mosaic.
- Placing a capture by control points.
- One ground for touching tiles (no steps, but at city scale one height
  again), a smooth ground field subtracted per splat (it bends the splats
  and needs a ground under every tile), and a DEM, for now.

**Revisit if** the seams between voxels won by different scans show (a
smoothing of winners across neighbouring voxels is the open item), the page
pool starves with every tile loaded (iOS first: 64 root pages of 96), a
scan arrives in another zone, the steps between tiles' grounds show
(`mosaic.json`'s `ground_steps`), or a tile whose ground is hidden sinks.

This supersedes the 2026-10-29 entry "A header-placed capture's height is
its `offsetz` less its group's median": a capture is grounded on its own,
by its `GROUNDZ`.

This supersedes the 2026-10-23 entry "The splat loader owns the capture
contract: `.spz` only", in its first half: the loader now takes `.ply` only,
for the same reason, that `build-lod.sh` reads nothing else.

---

## 2026-10-29 — `process-splat.sh` moves to splat-transform 3.10.x

**Decision.** The script requires splat-transform 3.10.x, installed globally,
and refuses any other version, where it required 3.4.x. 3.10's library has no
`writeFile`, so the density cut writes the kept rows through `writeSource`,
gathering them with `dataTableToChunkSource` instead of
`DataTable.clone({ rows })`. `infra/specs/process-splat.md` revision 9. This
acts on the "revisit if splat-transform changes the library API" clause of
the 2026-10-21 cleaning entry; the rest of that entry stands.

**Why.** 3.10.3 is the version installed, and 3.4.x is no longer where
splat-transform's development is. Every existing `test/process-splat.sh` case
passes on 3.10.3 unchanged, so what is kept and written does not change.

**Rules out.**
- Supporting 3.4.x and 3.10.x side by side: the write call differs, and two
  library paths would need two test runs.
- Pinning a copy in an `infra/package.json`: the global check is still
  enough while one person runs the script.

**Revisit if** splat-transform changes the library API again (the version
check fails first), or the memory and time figures, measured on 3.4.x, turn
out materially different on 3.10.

## 2026-10-29 — A header-placed capture's height is its `offsetz` less its group's median

> **Superseded** by "The splat captures become a mosaic" (2026-10-29,
> heights revised 2026-10-30): each tile is grounded on its own, by the
> `GROUNDZ` the mosaic estimates from its splats, and the datum groups are
> removed. What this entry ruled out, "setting each capture's own ground on
> the map's", is now the rule: steps between neighbouring tiles are the
> accepted cost.

**Decision.** In `header` mode, `altitude_m` is `OFFSETZ − datum`. The
captures are sorted by `OFFSETZ` and split wherever neighbours differ by more
than `splats_datum_gap_m` (5 m). Each group's datum is its median `OFFSETZ`,
computed at every load. The delivered scans form one group, datum 26.60 m.
Splat spec revision 11. This amends the entry below: the header's height is
no longer drawn as it is.

**Why.** The terrain-less map cannot draw an ellipsoidal height, and drawing
it as it is put every capture 25 m up. The captures' RTK heights are what
stitch them together, so they are kept relative to each other and shifted
together. Only `OFFSETZ` is used, because it is the RTK value the file's frame
is defined by. A capture's ground, its measured antenna height `H` and a
nominal antenna height are all estimates, and none is assumed. So each origin
(the antenna) lands near 0 m, and the captures' ground lands 1.4–1.7 m below
the map's.

**Rules out.**
- Subtracting `H` or a nominal antenna height.
- Setting each capture's own ground on the map's, which is the
  control-point mode's way. Neighbouring grounds differ by up to 1.7 m, so
  overlapping captures would meet with a step.
- A fixed datum. A capture added to a group can now move it.
- Grouping by position. Height alone was chosen, so a gap set under the 1.24 m
  between KZ0918-093638 and KZ0918-101007-1, which overlap, would split them.

**Revisit when** a capture lands far enough from the rest to need its own
group while still touching them, or when the map gains terrain.

---

## 2026-10-29 — A splat capture is placed by its PLY header by default, height and all

> **Superseded in part** by "The splat captures become a mosaic" (2026-10-29):
> the header is now the only placement; the control-point fit is removed.

*Superseded in part by "A header-placed capture's height is its `offsetz`
less its group's median" (above), 2026-10-29: `altitude_m` is no longer
`offsetz` as it is, so the captures no longer float 25 m up. The rest
stands.*

**Decision.** `04_splats.sql` gains `splats_placement`. Its default,
`header`, places each capture from its scan's PLY georeference alone, which
`infra/scripts/georef.mjs` copies into `data/3dgs/georef.csv`. The origin is
`(offsetx, offsety)` through PostGIS's UTM. The heading is the geodesic
azimuth of grid north, the scale is UTM's 1/k, and `altitude_m` is
`offsetz`, the origin's WGS 84 ellipsoidal height. `control_points` keeps the
fit, unchanged, and `load.sh` passes `SPLATS_PLACEMENT` through.
`splats.rms_m` and `points` become nullable. The app is unchanged. Splat spec
revision 10, `infra/specs/georef.md`.

**Why.** The captures should be drawn as the scanner's own georeference has
them, with nothing from the control points in between, including their
antenna height `H`, which is measured on the unaligned Gaussians. The
height is the header's on purpose. The map has no terrain, so the captures
float about 25 m up (the ~19 m geoid plus the ground's own height), and that
is accepted. Horizontally the two ways agree to the fit's residual: the
generated control points come through the same header.

**Rules out.**
- Reading the PLY header in the database: the `.spz` has none, and
  `original/` is not mounted.
- Taking the offset from `.align.json`: 7 of the 22 scans are not aligned and
  have none.
- Subtracting the geoid (`gnss.csv`'s `undulation`), or setting the ground on
  the map's in this mode.
- Deleting the control-point fit.

**Revisit when** the map gains terrain in a known vertical datum, or the
header and control-point placements are compared and one way wins for good.

---

## 2026-10-27 — A tree is picked by what is drawn: a ray on the meshes, a radius on the circles

**Decision.** Clicking a tree opens a card with its inventory row, and the
tree under the pointer and the selected tree are marked
(`src/layers/tree/specs/tree-info.md`). Where the meshes are drawn, the pick
is a three.js ray against the mesh instances, unprojected through the last
frame's `mainMatrix`. Elsewhere it is `queryRenderedFeatures` on the circles,
padded 6 px. The marks are feature-state on the circles and a per-instance
colour on the meshes, at a gain of 3. Martin now also publishes `place_note`
and `survey_date`. The tree mount gains `pick` and `select`, and owns the
hover. The host owns the popup and places it to the right of the tree's base.

**Why.** Under this map's pitch, a tall crown is drawn far from its base
point on screen. Picking by the base point would open the wrong tree, or none.
The ray needs nothing the layer does not already hold, and runs on the CPU, so
it is tested without GL. Feature-state marks a circle without changing the
record, so hovering never re-syncs GeoLibre. The gain exists because the browser
showed the plain multiply darkening a dark crown into no visible mark. The card
went beside the base because, placed above it, it covered the tree it described.

**Rules out.** Reading MapLibre's depth buffer to stop picks through
buildings (a GL readback on every mouse move). A separate highlight record or
geometry. `UpdDate` and the TWD97 coordinates, which `infra` drops at load.

**Revisit if** a picked tree behind a building confuses people; if a dense
park at z14–15 makes a single marked dot too small to find; or if hovering
costs frames on a full 20,000-instance view.

---

## 2026-10-25 — A scan's control-point `H` is its antenna height, measured on its own Gaussians

> **Superseded** by "The splat captures become a mosaic" (2026-10-29): the
> control points and their generator are removed.

**Decision.** `control-points.mjs` writes `H` as the scan's GNSS antenna
height above the capture's ground. It takes 50 RTK fixes spread through the
scan and, under each one, the densest 15 cm layer of solid Gaussians within
1 m and 0.5–3 m below it. `H` is the median over those samples, and the
script refuses a scan with fewer than 10 samples or a height outside
1.0–2.5 m. The loader's `mean(H − scale·Z)` then sets the capture's ground on
the map's ground. The loader and the app are unchanged.
`infra/specs/control-points.md` revision 8.

**Why.** With `H` blank, the loader put the antenna on the map's ground, and
every capture sat 1.36–1.73 m too low. Heights differ by scan, in two
groups, so a single constant would not do. The PLY's Gaussians, not the
lidar, because:
- `H` must put this file's ground on the map, and the PLY is what gets
  placed;
- every scan has a PLY, while 7 of 22 lack the lever arm the lidar needs.

The lidar agrees to about 3 cm and is tighter per sample.

**Rules out.**
- A per-point `H`: any one spot may be a car roof.
- Terrain: the map ground is 0 m everywhere.

**Revisit if** the map gains terrain, or a scanner is carried at varying
heights within one scan, which would show as a wide p10–p90 in the
script's output.

---

## 2026-10-25 — A splat capture's origin is read from `lng`/`lat` properties, not its tile point

**Decision.** The `splats` table gains `lng` and `lat`, `double precision`
columns generated from `geom`. Martin publishes them as `float8`, and
`splatOf` takes `lngLat` from them, never from the MVT point. The point stays
in the tile, to say which tiles hold a capture. Splat spec revision 8.

**Why.** MVT geometry is integers on the tile's `extent` grid. At the app's
z14 with `extent: 4096`, that grid is about 0.54 m in Taipei. Decoding the
live tiles showed each capture's origin 0.12–0.37 m off its solved value, in a
different direction per capture. Overlapping captures were drawn up to about
0.5–0.7 m apart, while the 3dgs-viewer, which reads `control_points.csv`
directly, lined them up. Everything else in the placement was already exact:
through the table's values, every control point lands within 1 mm of its RTK
fix.

**Rules out.**
- A larger `extent`: it only shrinks the error, and ties the origin's
  accuracy to a tiling setting.
- Fetching z20 tiles for the origin: still about 1 cm off, and many more
  fetches.
- Reading any position from tile geometry where exactness matters.

**Revisit if** the splats stop being served as MVT (a JSON endpoint would
carry the doubles directly), or a capture property needs more precision than
`real` gives.

---

## 2026-10-24 — `process-splat.sh` aligns a capture before cleaning it, in the PLY's own frame

**Decision.**
- **A new step 0, `infra/scripts/splat-align.mjs`**, ports steps 1–2 of the
  XGRIDS handoff's `align.py`: fit the scan's trajectory to its RTK-fixed
  GNSS (lever arm from `map_config.json`), carry the lidar `octree.bin` into
  the PLY's frame, ICP it against the solid Gaussians, and move every
  Gaussian by the inverse — one rigid correction. Spec
  `infra/specs/splat-align.md`; `process-splat.md` revision 8.
- **The frame is not converted.** `align.py` goes on to ENU; this stops in
  the PLY's own frame (UTM less the header's offset).
- **Node, not the handoff's Python.** `utm()` moves from
  `control-points.mjs` to a shared `scripts/utm.mjs`.
- **A scan the step cannot check is served unaligned, not refused**: one
  missing any of the five files it reads (7 of the 22 delivered have no
  `map_config.json`; *superseded in part* 2026-11-03: the files are those of
  the scanner module its PLY's `comment source` names, and a source with no
  module is skipped too), or one whose validation fails (ICP inliers ≤ 40%, or
  RTK p95 > 0.10 m) — the latter with an error line, and the run still
  succeeds. A file that is there but wrong still fails the scan.
- `source/<scan>.align.json` records what was done to each `.spz`.

**Why.** The frame: `control-points.mjs` and `04_splats.sql` already work in
it, the loader's similarity fit absorbs everything ENU would remove (−0.62°
grid convergence, 0.99987 scale), and skipped scans stay in the same frame
as aligned ones. Node: the infra tools have no Python, and this needs only a
k-d tree, a 3×3 fit and the UTM series the repo already had. Serving
unaligned: the user's call — a capture placed by its header, as before, is
better on the map than none.

**Rules out.** ENU or ECEF coordinates in `source/`. A Python dependency in
`infra/`. Hand-measured control points on an aligned capture without
re-measuring after each re-align (it moves by up to `correction_max_m`).

**Revisit / open.** Run on the 15 scans with every file: see the spec's
table. KZ0918-075047 and the other K2 scans fail on the RTK fit (p95 ~1 m)
— likely a lever arm or frame difference in K2's `map_config.json`, not
investigated. KZ0917E is corrected by 1.7 m / 0.44°, more than any other;
check it by eye. Corrections near 0.10 m read `pass` or `corrected` with the
sampling seed, as they do in `align.py`.

---

## 2026-10-24 — `clean-splat.sh` is renamed `process-splat.sh`

**Decision.** `infra/scripts/clean-splat.sh` becomes
`infra/scripts/process-splat.sh`, with its test (`infra/test/process-splat.sh`)
and spec (`infra/specs/process-splat.md`, revision 7). What it does does not
change. Earlier entries keep the name they were written with.

**Why.** The script is the one step from a capture as delivered to the file
served, and it is about to do more than clean.

**Rules out.** A second script for the steps to come: they join
`process-splat.sh`, behind their own spec revision. Calling the script "the
cleaner" in docs or tests; it is "the splat processor".

**Revisit / open.** The name is ahead of the work: no step other than
cleaning is specified yet. If none is, `clean-splat.sh` is the honest name
again, and this entry is superseded.

---

## 2026-10-23 — The splat loader owns the capture contract: `.spz` only, one line measure

> **Superseded in part** by "The splat captures become a mosaic" (2026-10-29):
> the loader takes `.ply` only, and the control-point generator is gone.

**Decision.**
- **`04_splats.sql` accepts `File` only as `.spz`**, in lower case. It used
  to accept `.spz .ply .splat .ksplat .sog`. Splat spec revision 7.
- **`control-points.mjs` checks the line the loader's way**: the smallest
  singular value of the three picked points' centred x, y, at least 2 m,
  instead of point 3's distance from the line 1–2. control-points spec
  revision 7. Picking does not change.

**Why.** The two tools disagreed with the loader in ways that showed up at
the wrong moment.
- A `.ply` row passed the row check, but `build-lod.sh` reads only
  `<scan>.spz`, so its LoD could never exist. The load then failed with
  "its LoD … is not in …", which names the wrong cause.
- (0,0), (100,0), (50,2.2) passed the generator (2.2 m off the line) but
  failed the loader (1.80 m across). `test/control-points.sh` has this case,
  and it fails on the old generator.

**Rules out.** Accepting a capture format at load that the LoD build cannot
read. A second measure of "too close to a line" anywhere in the pipeline.

**Revisit / open.** If `build-lod.sh` learns to read another format, the
loader's list grows with it, in the same change. The LoD name rule (`.spz` →
`-lod.rad`) is still written once in SQL and once in `lodUrlOf`, with no test
spanning the two. A test in `app/` that read `infra/` fixtures would bend the
"app never imports from infra" rule.

---

## 2026-10-23 — One `LocalFrame` in `lib/tiles`, with its conversions and the tile planner

**Decision.** `src/lib/tiles/frame.ts` owns the local metre frame:
`LocalFrame` (moved from `prisms.ts`), `frameAt`, `toLocal`,
`mercatorToLocal` and `localToMercator`. Every layer that placed things in such
a frame now converts through these: sunlight's `Domain` (`toLocal`,
`fromLocal`, `tileSquareLocal`, the coverage test), AO's frame, the tree
layer's instance offsets, the splat layer's anchor (`Anchor = LocalFrame`),
`placeTile` and the USD export's `projection`. `planAoTiles` and
`planSplatTiles` were the same algorithm. Both are replaced by `planTiles(frame,
footprint, halfM)`, and their tests moved to `lib/tiles/frame.test.ts`.

Nothing is drawn differently. Each conversion does the same floating-point
operations as the code it replaces (`-(a − b)` and `(b − a)` round the same),
and the tree layer still reads its points through MapLibre's
`MercatorCoordinate`.

**Why.** Six modules wrote `(p − origin) / metre` with the y flip by hand,
and only sunlight's copy was tested. A sign slip in one would have shown only
in the browser.

**Rules out.** A layer converting between Mercator and local metres by hand,
or a third copy of the clipped tile planner.

**Revisit / open.** `mercatorToLngLat` is still in `sunlight/frame.ts`, and
`lib/usd/frame.ts` has an inline copy of it. It could join `grid.ts` when a
third user appears.

---

## 2026-10-23 — The splat layer's frame and residency are pure modules

**Decision.** Two parts of `ThreeSplatLayer` move into pure modules in
`src/layers/splat/`, and the layer only carries out what they return:
- `frame.ts`: `placeCapture(splat, anchor)` returns `{ matrix, origin, axes }`,
  a capture's whole transform in the anchor's frame, already split into the
  part Spark's mesh matrix carries and the part the stretch carries. It also
  holds the anchor (`anchorAt`, `rebased`) and `similarity` / `axesOf`, which
  were in `schema.ts`. The test-only `placement()` is gone. Its tests now
  check `placeCapture`, matrix then stretch, against the same formula.
- `residency.ts`: `Residency<T>` keeps the known, queued, loaded, loading and
  failed captures, and applies the nearest-first, one-at-a-time,
  `SPLAT_KEEP_M` and `SPLAT_MAX_CAPTURES` rules. It returns what to load,
  evict and unload. The layer keeps only each capture's mesh and stretch, as `T`.

Behaviour does not change. `mount.test.ts` passes with its assertions
unchanged, reading the loaded meshes through `Residency` instead of a private
map.

**Why.** The math that shipped (`place()`) and the rules for what loads lived
as private state inside the GL class. They could be tested only through fake
Spark and casts to private fields, and the tested `placement()` was not the
code that ran. Most of this branch's fixes were in these two places.

**Rules out.** Frame or residency logic written inline in `splatLayer.ts`; a
new rule goes into the pure module, with its test.

**Revisit / open.** The `{origin, metre}` local frame recurs in tree, AO,
sunlight and usd. Done in the entry above: `Anchor` is now `lib/tiles`'s
`LocalFrame`.

---

## 2026-10-23 — The splat tools live in `infra/scripts/`

**Decision.** `clean-splat.sh`, `build-lod.sh`, `control-points.mjs` and
`splat-density-cut.mjs` move from `infra/` to `infra/scripts/`, and are run
from `infra/` as `./scripts/<tool>`. `load.sh` stays at `infra/load.sh`: it
is the stack's one entry point, and the root quickstart runs it there. The
tools' behaviour does not change; the loader's missing-LoD message names the
new path. Earlier entries keep the paths they were written with.

**Why.** The four are offline steps run by hand, one capture at a time, and
they had crowded `infra/`'s top level beside the stack's own files.

**Rules out.** A new splat tool at `infra/`'s top level.

**Revisit / open.** If `load.sh` gains siblings (a teardown, a reset), they
could join it in `scripts/`; for now one entry point stays where it is.

---

## 2026-10-23 — `TileStore` has a `dispose()` that aborts its fetches

**Decision.** `TileStore.dispose()` aborts every fetch in flight, through one
`AbortController` whose signal every tile and TileJSON fetch carries. It also
drops the queue and clears `onChange`. Once disposed, the store accepts no
`want`, and a fetch that settles anyway writes nothing. The splat layer calls
it from its own `dispose`, as its spec has always said it should.

**Why.** Before this, an owner could only set `store.onChange = null`. That
silenced the store but left up to `FETCH_CONCURRENCY` requests running
against a layer that was gone. The splat layer is the first owner whose spec
says to dispose the store.

**Rules out.** Tearing a layer down by detaching it from its store alone, for
any new owner.

**Revisit / open.** Sunlight and AO still only set `onChange = null`. Moving
them to `dispose()` changes their specs' teardown, so it is left for a change
of its own.

---

## 2026-10-23 — Splat captures are fitted on WGS 84 and drawn with per-axis metres

> **Superseded in part** by "The splat captures become a mosaic" (2026-10-29):
> the loader no longer fits; each tile is placed by its header. The per-axis
> metres the layer draws with stand.

**Decision.**
- **`04_splats.sql` fits on the WGS 84 ellipsoid**, equirectangular at the
  points' centroid with its radii N and M, not on the map's sphere. `scale`
  and `heading_deg` keep their meaning: true metres per file unit, and file +y
  clockwise from true north.
- **The layer draws each axis with the map's metres per true metre**,
  `trueMetreAxes(lat)` = (R/N, R/M) in `lib/tiles/grid.ts`, at the capture's
  own latitude: `placement = diag(east, north, 1) · similarity`.
- **The per-axis part is a Spark world modifier** (`splat/stretch.ts`), about
  the capture's origin. `mesh.matrix` keeps the similarity only.

**Why.** The map draws latitude/longitude on a sphere, which stretches true
metres unevenly: at Taipei a true metre is 0.99828 map metres east and 1.00381
north. A uniform scale cannot match both. So the sphere fit (2026-10-22, *A
scan's control points come from its PLY's georeference*, which called the
residual "deliberate") left 0.13–0.22 m RMS on the KZ0918 scans. The error
also grew away from the points, to 0.3–0.6 m at 150 m out. Fitting and drawing
in true metres leaves millimetres: the scans now load at scale 1.0001 (UTM's
1/k), heading 359.38° and RMS 0.000 m.

**Rules out.**
- Putting `diag(east, north, 1)` in `mesh.matrix`: Spark 2.3.1's default
  path keeps only the mean of the three scales, which draws worse than the
  sphere fit (0.15–0.31 m median).
- `covSplats` mode, which would carry the full matrix: a paged mesh never
  sets `extSplats`, so `SplatMesh({ covSplats: true, paged: true })` throws.
  It also crashed Spark's worker with two load-time LoD trees.
- Baking the stretch into the files: a file stays drawn as stored.

**Costs.** The modifier adds a few vector operations per splat to Spark's
generator. Its fps cost with both captures was not measured with this
change. The Gaussians' shapes are not stretched (0.4%, not visible).

**Revisit if** the modifier costs more than 10% fps (open question 1 of the
draft: is 0.1–0.4 m worth it?), or a Spark release makes `covSplats` work with
paged meshes.

---

## 2026-10-23 — Splat captures are drawn from paged LoD trees built in infra, and unloaded by distance and count

> **Superseded in part** by "Spark's page pool holds float32 centres, in 128
> pages on desktop" (2026-11-17): the desktop pool is 128 pages, not Spark's
> default 256, at float32 centres, so a 128-page pool is no longer ruled out.

**Decision.**
- **infra builds each capture's LoD tree offline** with Spark's own
  `build-lod --quality` at the app's pinned version (v2.3.1), in a
  `rust:1.88-bookworm` container (`infra/build-lod.sh`), **chunked**
  (`--rad-chunked`): a header `<stem>-lod.rad` and one `<stem>-lod-<n>.radc`
  per 64 K-splat chunk, served at `/3dgs-lod/`. The splat load fails for a
  capture without its header.
- **The app draws it paged** (`SplatMesh({ url: lodUrlOf(…), paged: true })`):
  Spark reads the header by byte range and fetches each chunk file whole
  into a page pool of fixed size. Each chunk has its own ETag, so it is cached
  and revalidated on its own. The pool and `lodCleanupTimeoutMs` are left at Spark's defaults
  (256 pages on desktop; 3 s), and the draw budget is not capped.
- **Captures are unloaded**: on a settled view past `SPLAT_KEEP_M` (10 km)
  from the centre, and beyond `SPLAT_MAX_CAPTURES` (16), farthest first.
- **The `.rad` URL is derived from `file`** (`<stem>-lod.rad`), not
  published as a column. The rule lives once in `schema.ts` (`lodUrlOf`) and
  once in `04_splats.sql`.

**Why.** Memory grew with every capture ever reached. A non-paged mesh holds
every splat, and with `Infinity` nothing was ever released. The two KZ0918
captures (31.6 M splats) held **6.8–6.9 GB** in a Spark-only harness. Paged,
the same two hold **2.4 GB, flat** over a 2-minute soak (2.0 GB with a
128-page pool). In the app they add about 3.1 GB, flat, to its 1.85 GB.
The fps is unchanged (39 against 37.6), and a capture draws at once instead of
after a 25–35 s tree build. The `.rad` lands within 0.26 px of the `.spz`
drawn without LoD, so the control points hold. The spike is recorded in
`src/layers/splat/specs/spec.md`, *Level of detail*.

**Rules out.** Building the tree in the browser; evicting non-paged
captures (a capture that came back would cost a whole re-download and a
rebuild); a 128-page pool (it refetched about 19 chunks a second while
moving, against 11 at 256, for 0.35 GB less); capping the budget at the pool,
which was decided first and dropped once the spike showed the pool is full at
any budget; a `lod_file` column; a single-file `.rad` read by byte ranges,
which is what the spike measured (the chunks hold the same data; chunked was
chosen after, for per-chunk caching and a server that need not serve ranges
for anything but the header).

**Costs.** infra gains a build step of 2.5–4 minutes per capture, needing
up to 5 GB of Docker's memory, and a `.rad` 1.5× the `.spz`. While the camera
moves, pages are refetched continuously (about 12 MB/s at 256 pages), which
is harmless against the local nginx and would matter over a network. The
pool's 256 MB is allocated on the GPU, and again on the CPU, as soon as a
capture loads.

**Revisit if** the files are served over a real network (refetch rate, the
pool size); a capture carries spherical harmonics (`--cluster-sh`, and
`build-lod`'s `gpu` feature); Spark changes the `.rad` format or the pager;
or `SPLAT_MAX_CAPTURES` is reached in practice.

---

## 2026-10-22 — A scan's control points come from its PLY's georeference

> **Superseded** by "The splat captures become a mosaic" (2026-10-29):
> the control points, `control-points.mjs` and the fit they fed are removed.
> The PLY's georeference stays: the mosaic places each scan by it.

**Decision.** `infra/control-points.mjs` writes a scan's control points from
its RTK-fixed GNSS fixes (status 4) and the georeference in
`original/<scan>/point_cloud.ply`'s header: X, Y, Z = UTM(fix) − `offsetx/y/z`
in the zone `epsg` names, through a Krüger UTM in the script. `poses.csv` is
not read. A capture without a georeference — not a PLY, no `epsg` or offset,
a non-UTM EPSG, a shift or scale other than the identity — is refused. `H`
stays blank. The loader and the app are unchanged. Specs:
`infra/specs/control-points.md` revision 4, `src/layers/splat/specs/spec.md`
revision 4.

**Why.** The KZ0918 PLYs as now delivered are georeferenced (UTM 51N less the
first GNSS fix: the header's offset is that fix to under 1 mm, and every RTK
fix lies on the splats), and not in their poses' frame, which is turned 21.9°
and 91.3° from them. The poses-based points made the loader solve the poses'
heading and apply it to captures already facing north: they drew 18 m and
166 m off (median), with good RMS (0.06, 0.24 m), since the points agreed with
each other. Through the header they load at heading ≈ 359.4°, origin 15–17 cm
from the first fix, RMS 0.13–0.22 m.

**Rules out.** Points from `poses.csv`; reading the georeference in the
loader or the app instead of going through control points (one path for
every capture, with the fit's checks); guessing what a shift or scale means.

**Costs.** The header is trusted, not checked against the vertices: a header
that lies loads plausibly and wrong. The residual of 0.1–0.2 m is the map's
sphere against UTM's ellipsoid (~0.3% more north–south), deliberate in
`04_splats.sql`. *(Superseded 2026-10-23: the loader fits on WGS 84, and the
layer draws per-axis metres. See* Splat captures are fitted on WGS 84 *.)* With `H` blank the antenna's height (~1.7 m) is put on the
map's ground, so the captures sit that far low, as before.

**Revisit if** a delivery carries a shift or scale, a non-UTM CRS, or a header
that does not match its vertices; or when the captures' height is taken on.

---

## 2026-10-22 — One frame for a capture, its poses and its control points

*Superseded in part by "A scan's control points come from its PLY's
georeference" (above), 2026-10-22: the frame is the file's and the control
points', not the poses'; the KZ0918 files are georeferenced PLYs, not y-down.*

**Decision.** A capture's splat file, its scan's `poses.csv` and its rows of
`control_points.csv` share one frame: the file's coordinates as stored, z-up,
the ground on x/y, origin at the first pose. Nothing converts between them:
`04_splats.sql` reads X, Y, Z as file coordinates (`file x = X`, …), and the
splat layer draws the file as stored (`placement` = `rotateZ(−heading) ·
scale`). Each scan's heading and origin come from its control points'
latitude/longitude. Specs: `src/layers/splat/specs/spec.md` revision 3,
`infra/specs/control-points.md` revision 3.

**Rules out.** The y-up measuring frame (`file x = −X, file y = Z, file z = Y`)
for hand-measured points: they are read in the file's stored coordinates. Any
fixed or per-scan conversion of the poses — (y, −z, −x) held for
KZ0918-090946 and not for KZ0918-075047, which is 67.3° further turned. A
fixed `UPRIGHT` rotation in the layer for y-down files, and turning the poses
to north from their GNSS (it assumes every splat is stored world-aligned):
both drafted and dropped.

**Costs.** The frame is a contract on the delivery, checked by nobody: a file
stored another way renders on its side or turned, with a good fit. The KZ0918
files as delivered are stored y-down and not in their poses' frame, so both
render wrong until they are redelivered in it. Hand measuring in a y-up viewer
needs its turn undone first.

**Revisit if** splats keep arriving in a frame other than their poses' (then
a conversion step, reading the splat, is worth building).

---

## 2026-10-22 — A scan's control points can come from its trajectory

*Superseded by "A scan's control points come from its PLY's georeference"
(above), 2026-10-22.*

**Decision.** `infra/control-points.mjs` writes a scan's rows of
`control_points.csv` from `original/<scan>/poses.csv` and `gnss.csv`: three
poses — the farthest-apart pair and the one farthest from their line — each
with the GNSS fix nearest in time, used only when that fix is RTK fixed
(status 4) and within 0.1 s, written with their x, y, z unconverted (the entry
above). `H` is blank. It replaces only those scans' rows; the hand-measured
ones are kept. Spec: `infra/specs/control-points.md`.

**Rules out.** RTK float or worse fixes (30% of KZ0918-075047's), a fix that
is not the nearest, and the GNSS altitude as `H` — it is ~27 m above sea level,
and would float the capture that far above the map's ground.

**Costs.** The script never reads the splat, so it cannot tell a splat that is
not in its poses' frame. `data/3dgs/control_points.csv` gains a writer besides
the person measuring.

**Revisit if** the scanner's lever arm shows on the map.

---

## 2026-10-22 — Splat originals are scan folders; the cleaner reads their one `point_cloud.<ext>`

**Decision.** `infra/data/3dgs/original/` holds one folder per scan, as
delivered, and `clean-splat.sh <scan>` reads the folder's one
`point_cloud.<ext>` — `.ply`, `.compressed.ply`, `.sog`, `.spz`, `.splat` or
`.ksplat` — and writes `source/<scan>.spz`. Nothing else in the folder is
read. A folder with two (KZ0918-090946 had a `.ply` and a `.sog`) is refused,
naming both. Spec: `infra/specs/clean-splat.md`, revision 5.

**Rules out.** Copying a scan's splat out of its folder and renaming it by
hand before cleaning. Reading only `point_cloud.sog` (revision 3, the same
day): KZ0918-090946 arrived again as a `.ply`. Choosing among several by a
fixed order of loss: two exports of one scan are the operator's choice, not a
guess. A `point_cloud.mjs`: splat-transform would run it, and the folder is
delivered data.

**Costs.** The KZ0918 scans are 3× the KY0917 captures: 19.3M Gaussians peak
at 3.5 GB and take ~2.5 min, and serve 257 MB. SOG stores scales in a codebook
that pools rare values, so the cleaner's size-cut test uses 64 Gaussians at
each size. The scans are y-up, not z-up; placing them is a separate change.

Served scans stay SPZ v3 (`source/<scan>.spz`). Serving SOG was tried the
same day and reverted: 143 MB against 183 MB for KZ0918-090946, same count,
but a second lossy quantisation of scans delivered as SOG.

**Revisit if** scans arrive in a multi-file format (`meta.json`, `.lcc`), or
a scan needs two of its exports merged.

---

## 2026-10-22 — The splat frame is anchored, not recentred every frame

**Decision.** `ThreeSplatLayer` builds its frame at an anchor set when it first
plans tiles, and moves it to the view centre only on `viewSettled`, past
`SPLAT_REBASE_M` (20 km). Each mesh's matrix is set when its capture loads and
when the anchor moves, never per frame. `metre` is the anchor's; each capture is
scaled by its own latitude's metre over it. Spec: `src/layers/splat/specs/spec.md`,
*The frame*.

**Why.** Spark caches each mesh's world transform when it updates, and that runs
a tick after the draw (skipped while a sort is running), while the draw uses the
live camera. Recentring every frame moved every mesh's world transform, so
during a drag the captures slid against the buildings and snapped back once the
map settled.

**Rules out.**
- Recentring at the map centre every frame (the first version).
- Spark's `preUpdate: true` instead: the cache is still not rebuilt while a sort
  runs and the LoD mapping has changed, which is most frames of a drag.

**Costs.** When the anchor moves, at most one frame may draw Spark's old cache.
Revisit if captures are viewed farther than 20 km from where the view settled
without a settle in between, or if Spark comes to rebuild its cache in the frame
it draws.

---

## 2026-10-21 — Splat captures are cleaned before they are served; `raw/` is now `source/`

> **Superseded in part** by "The splat captures become a mosaic" (2026-10-29):
> the cleaned scans are `clean/<scan>.ply`, and `source/` is no longer read
> or written. The cleaning stands.

**Decision.** `infra/clean-splat.sh` turns a capture as delivered, in
`infra/data/3dgs/original/`, into the file the `files` service serves, in
`infra/data/3dgs/source/` (formerly `raw/`). Outliers are found from the
capture's own distribution: it counts Gaussians in 2 m cubes, takes the cube
the median Gaussian sits in as the typical density, and drops every cube
holding under 1% of it. Then it drops Gaussians with any axis over 0.25 m,
runs splat-transform's floater filter, and writes SPZ v3. `source/` is the one
part of `infra/data/` a script writes; it can always be rebuilt from
`original/`. Spec: `infra/specs/clean-splat.md`.

With the defaults: A 2,835,204 → 2,685,252 (5.3%), B 6,454,811 → 6,216,275
(3.7%), C 6,559,715 → 6,293,120 (4.1%). The density cut alone is 3.5 / 2.6 /
1.9%. The floater filter alone removed 8 Gaussians from A: its 5 cm voxels are
sized for objects, not a 300 m street capture.

**Rules out.**
- A fixed radius around the median, the first version: C is 300 m long with a
  side arm, and 60 m cut 17.7% of it.
- Rules on the capture's axes (Tukey fences, percentile boxes): C's middle half
  is 10 m wide in y while its side arm reaches 84 m, so a y fence cuts it; a
  diagonal street fits a box badly.
- A density count on ground columns: it kept Gaussians at 90–128 m above every
  capture, floaters over a dense street. Cubes leave 24–30 m, the buildings.
- splat-transform's connectivity filter (`-C`): 6% of A in 1 m blocks,
  possibly real parts that do not touch the main cluster.
- Cleaning in place in the served directory, with a backup beside it (it mixes
  cleaned and uncleaned files, and a second run cuts an already-cut file).
- SPZ v4, splat-transform's default: not gzipped, and Spark 2.3.1
  (`getSplatFileType`) recognises an SPZ only by gzip magic, so it does not
  load.

**Costs.** The density cut needs splat-transform's library API, not just its
CLI (`infra/splat-density-cut.mjs`), so the script holds the version to 3.4.x
and a whole capture in memory (~1 GB for 95 MB). splat-transform cannot write the v2
the captures were delivered in, so a served capture is v3, which compresses
worse: B is 96.6 MB served against 93.3 MB delivered, after a 3.7% cut. The clean is a manual step, not part of
`load.sh`.

**Revisit if** Spark reads ungzipped SPZ v4, splat-transform 3.5 changes the
library API (the version check fails first), or a capture is so sparse
overall that 1% of its typical cube is noise — then `--min-density` goes up
for it, or the rule gains a floor.

---

## 2026-10-21 — The map's canvas has no MSAA

**Decision.** `useMapEngine` creates the map with
`canvasContextAttributes.antialias: false`. Before it was `true`, by default
rather than by decision.

Measured in the app, rotating over KY0917A with every layer on: 10 fps with
4× MSAA, 34 fps without (DPR 2: 15 → 32). KY0917B alone in the test page:
16 → 38 fps with LoD, 7 → 17 without. The frame time scaled with the LoD
splat budget while the splat layer's CPU time stayed at 0.2 ms, so the cost was
in the GPU, and Spark's own docs say WebGL anti-aliasing "doesn't improve
Gaussian Splatting rendering and significantly reduces performance".

**Rules out.** MSAA on the map. Recreating the GL context to switch MSAA off
only while splats show (a context swap rebuilds every layer and drops the
loaded captures). Buying the frame rate back with a lower LoD budget.

**Costs.** Building and tree-mesh edges are slightly stair-stepped at DPR 1.
They are not visible at DPR 2 (screenshots compared 2026-10-21). A structure
test in `lib/mount/structure.test.ts` keeps it off.

**Revisit if** MapLibre or three.js gets a post-process AA that can run after
the splats (FXAA/SMAA on the composited frame), or DPR-1 screens matter more
than splat frame rate.

---

## 2026-10-21 — Gaussian splats are drawn through Spark's LoD, built on load

*Superseded by "Splat captures are drawn from paged LoD trees built in infra"
(above), 2026-10-23: the tree is built offline and paged, and
`lodCleanupTimeoutMs` is Spark's default.*

**Decision.**
- **Each capture's LoD tree is built from its `.spz` as it loads**
  (`SplatMesh({ lod: true })`), and **`SparkRenderer({ enableLod: true })`**
  draws a per-view budget of splats from every loaded capture's tree (Spark's
  platform default: 2.5 M on desktop). `lodCleanupTimeoutMs: Infinity`, so a
  tree lives as long as its capture stays loaded.
- **`true`, not `"quality"`.** On KY0917B (6.45 M splats, M4): no LoD loads in
  1.1 s and rotates at 7 fps; `true` loads in 17.8 s and rotates at 15 fps;
  `"quality"` takes 76 s for 17 fps. The map still goes idle with both.

**Rules out.** Drawing every loaded splat every frame (15.8 M for the three
captures); a `"quality"` tree build at load.

**Revisit if** the load time hurts: build the LoD offline in infra and serve
Spark's paged LoD files instead, which is out of scope today
(`src/layers/splat/specs/spec.md`, *Level of detail*).

---

## 2026-10-20 — Gaussian splats: Spark inside a `ThreeLayer`, placed from control points in PostGIS

> **Superseded in part** by "The splat captures become a mosaic" (2026-10-29):
> captures are placed by their header, not from control points. Spark inside
> a `ThreeLayer` stands.

> **Superseded in part** by "the app fetches Martin and `files` directly; no
> proxy" (2026-11-07): the `/files` proxy and `FILES_PROXY_TARGET` are gone;
> the browser fetches `files` at `VITE_FILES_URL`.

*Superseded in part by "Splat captures are drawn from paged LoD trees built
in infra" (above), 2026-10-23: captures no longer stay loaded, and evicting
them is no longer ruled out.*

**Decision.**
- **Spark (`@sparkjsdev/spark` 2.3.1, pinned) draws the captures, inside a
  `ThreeLayer`** (`src/layers/splat/`), on the base's renderer, with no
  `prerender`. Portability rule 7 is unchanged.
- **`maplibre-gl-splat`, GeoLibre's own route, was rejected.** It is an
  `IControl` with its own DOM panel. Its `@dvt3d/maplibre-three-plugin` makes
  a second `WebGLRenderer` on the context (against rule 7), peers
  `three ^0.178` (an `ERESOLVE` against 0.186), and calls `triggerRepaint` after
  every frame, so the map never goes idle and sunlight and AO stop
  recomputing. GeoLibre 3.0.0 lists `"gaussian-splat"` in `LAYER_TYPES` but
  draws nothing for it in `@geolibre/map`.
- **The camera is split, not combined.** Spark culls in view space and sizes
  splats from a standard perspective, so `decomposeCamera` (`src/lib/three`)
  turns `projection(args, mercatorFrame(centre, metre))` back into `P · V`. A
  spike on MapLibre 6.10.0 found the split exact (round trip ≤ 3e-18, det
  +1, no skew; padding moves only the principal point), and those 18 matrices
  are now test fixtures.
- **Placements are solved from control points, in infra.** Each capture is
  placed from ≥ 3 points given in local `X, Y, Z` and `LAT, LON`
  (`infra/data/3dgs/control_points.csv`). `X, Y, Z` are read in the y-up
  frame the captures are measured in (a y-up viewer, which turns the file
  180° about up on open, then a 90° rotation about x) and converted to the
  file's own z-up frame (`x = −X, y = Z, z = Y`), which is what the app draws.
  The fit cannot catch a 180° turn of the measuring frame; it was found by eye. `sql/04_splats.sql` fits a 2D
  similarity and fails the splat load on a bad fit (RMS > 1 m, scale outside
  [0.8, 1.25], points bunched or in a line). Martin publishes the result as
  `splats`.
- **Files come from a static `files` service** (nginx, `FILES_PORT`, default
  3080), reached through a second same-origin proxy, `/files` →
  `FILES_PROXY_TARGET`. Martin serves tiles only.
- **Captures load lazily and stay loaded.** Nothing is fetched while the layer
  is hidden or below z15. Spark is its own chunk, and captures load one at a time,
  nearest first. *(Loading order and concurrency superseded 2026-11-06:
  nearest the current view, three at a time.)*

**Rules out.** A second renderer or a repaint loop on the map's context;
typing an origin and heading by hand; serving the captures from `public/`;
evicting loaded captures (all three are ~250 MB of GPU memory together); per-capture
visibility.

**Revisit if** a capture needs LoD paging (Spark's `enableLod`), a capture
is not z-up, Spark changes the shader assumptions `decomposeCamera` serves,
or GPU memory becomes the limit.

---

## 2026-10-12 — The tile proxy's target is a setting, `TILES_PROXY_TARGET`

> **Superseded** by "the app fetches Martin and `files` directly; no proxy"
> (2026-11-07): the proxy and `TILES_PROXY_TARGET` are gone; the app is built
> with `VITE_TILES_URL`. `MARTIN_PORT` on the infra side stands.

**Decision.**
- **The `/tiles` proxy forwards to `TILES_PROXY_TARGET`**, which defaults to
  `http://localhost:3000`. It is read with `loadEnv`, so it can come from the
  shell or `app/.env*`. Built by `tileProxy()` in `src/lib/tiles/proxy.ts`
  (spec: `src/lib/tiles/specs/proxy.md`).
- **There is no `VITE_` prefix.** The target is server-side only. The browser
  still requests the relative `/tiles/trees/{z}/{x}/{y}`, and `TREES` is
  unchanged.
- **A malformed value stops Vite at startup.** A wrong upstream used to fail
  far from its cause. On 192.168.81.32 an unrelated nginx held `:3000` and
  answered every tile with its `index.html` and a `200`, and MapLibre reported
  `Unimplemented type: 4`.
- **`server.proxy` and `preview.proxy` are both set.** `vite preview` is how
  the app is deployed.
- **infra publishes Martin on `${MARTIN_PORT:-3000}`.** Only the host side
  moves. Martin still listens on 3000 inside its container.

**Rules out.** An absolute tile URL in the bundle, a production web server in
front of `dist/`, and detecting a non-tile response at the proxy.

**Revisit when** the app is served by something other than `vite preview`.
That server then owns the `/tiles` route, or the source moves to a public
origin with CORS.

---

## 2026-09-30 — A tree's width is a surveyed column, and its scale is no longer uniform

**Decision.**
- **Canopy width is a nullable `canopy_width_m`**, loaded only from a custom
  drop-in's optional `CanopyWidth` column (after `TreeHeight`). The city
  extracts do not survey it, so every city tree is `NULL` and draws as before.
- **It is never derived.** Not from `diameter_cm` (9,319 rows record a blank as
  0, and DBH-to-crown fits are per species), and not from species, form or a
  neighbour.
- **The instance scale is `crownScale`**, one pure function in `tree/crown.ts`,
  used by the meshes, the sunlight occluders and the USD export. The vertical is
  `height × heightScale / baseHeightM`. The horizontal is `width / baseWidthM`
  where surveyed, and otherwise `height / baseHeightM`.
- **`heightScale` became vertical-only** for every tree, as the buildings' is.
  Before, it scaled uniformly and fattened trees as it stretched them.
- **A form's `baseWidthM` is a measured radius**, `radialWidthM`, not a
  bounding box. A box's width depends on the tree's hashed yaw.

**Rules out.** An estimated width for city trees, a clamp on odd width/height
ratios, and a per-consumer scale formula.

**Revisit when** the city publishes crown width, or a species-level
allometric table with a source is available.

---

## 2026-09-30 — USD export review: one pass joined, host rules pure, shared colour

**Decision.** After a review of the USD export:
- **A running export pass is joined.** `readFrame` keeps the pass while it
  runs, not only once it finishes, so the scene export's two overlays, which
  ask together, run one pass. A failed pass is not kept.
- **The host's rules are pure.** Which layers are exported, in what order, and
  when the button enables live in `src/lib/sceneExport.ts`. The host and the
  panel's *Includes* line share them, so the two cannot drift.
- **`settle` belongs to `lib/tiles`.** It drives a `TileStore`, so it sits
  beside it, not in the USD writer. `lib/usd` exports only what a layer or the
  host uses.
- **`nearExtentM` moved back into `sunlight/frame.ts`.** The export frame's
  side is the user's (*The side is the user's*, below), so the only reason to
  share it was gone.
- **One colour reading.** `src/lib/colour.ts` replaces four hex parsers and
  three ramp interpolations (direct sun, PET, the buildings' palette).
- **Specced, not removed.** The raster packages' extra metadata (`quantity`,
  `sunTime`, PET's parameters), the basemap's `style`, `kind = "component"`,
  sunlight's building attribution, the centred-grid check (as `failed`) and
  the *Includes* line.

**Rules out.** A second pass per export, and a host that re-encodes the
visibility table.

---

## 2026-09-30 — The USD export's light is a dome, `light.usdz`

**Decision.** The export's light is `light.usdz`, referenced as `/World/Light`:
one `DomeLight` at `/Light/Dome`, intensity 1000, white and untextured, in
every export, day or night. It replaces the sun `DistantLight` below, on
request. The sun's time, azimuth and elevation stay in its metadata, so a
consumer can add a sun. The sunlight mount's `exportSunUsd` became
`exportLightUsd`, which always returns a package.

**Rules out.** Directional sunlight and cast shadows in the exported scene: a
dome lights evenly from the whole sky.

---

## 2026-09-30 — The USD export carries the sun as a `DistantLight` *(superseded above)*

**Decision.** Every USD export whose sun is above the horizon adds
`sun.usdz`, referenced from the root as `/World/Sun`: one `DistantLight` whose
orient turns its local `+Z` onto the vector towards the sun. The sun comes from
the direct-sun layer's `sunPosition` at the set time and the frame's centre,
the same sun the shadows are cast with. It is exported whatever the overlays
show. Intensity is a neutral 1; the angle is 0.53°, the sun's diameter. The
mount exposes it as `exportSunUsd(frame)`, since the host may not compute the
sun itself.

**Rules out.** A physical unit for the intensity: renderers disagree, so the
consumer scales it. A light at night, or a moon.

**Checked.** In a browser export the light's azimuth and elevation equal the
panel's readout (188.58°, 61.91°). A Storm render seemed to show it lighting
the sun-facing sides, but `usdrecord` falls back to its own light: renders with
a scene light at intensity 0 and 1000 are identical. So no render verified it.

---

## 2026-09-30 — Direct sun and PET export over the whole square, from an export pass

**Decision.** At export time the direct-sun layer runs one extra light pass
over exactly the export square, with its own tile store (the square plus the
1,714 m fetch margin), its own occluders and render target, off screen. The
display is not touched. The grid is up to 4,096 cells per side: 0.5 m to a
2,048 m side, about 2.44 m at 10 km. PET maps the same pass's index grid,
which is kept for the frame and sun, so both overlays cover identical cells
from one pass. The display's occluder meshes moved into `occluders.ts`, so
both sets share the placement code.

**Supersedes** the crop in the entry below: a smaller side no longer crops
the display grid, and a larger side no longer leaves the overlays at 2 or
4 km. The `stale` rejection is gone.

**Measured.** At 10 km: 16% NoData (roofs), values in every quadrant,
identical NoData cells in both GeoTIFFs, and 50 s end to end (was 26 s).
0.5 km: 1,000² cells, 21 s.

**Revisit if** 2.44 m cells at 10 km are too coarse. Tiled passes at a fixed
cell size were considered: 10,000² cells at 1 m is about 400 MB per GeoTIFF.

---

## 2026-09-30 — The USD export's side is a slider, 0.5–10 km

**Decision.** The exported square's side is the USD export card's **Side**
setting (default 2 km), no longer the direct-sun grid's zoom-driven 2 or
4 km. Buildings, trees and the ground follow it. The direct-sun and PET
overlays are cropped to a smaller side (GeoTIFF rewritten, centre kept) and
keep their own grid under a larger one, since they have no values beyond it.
The raster stale check is now the centre only. *(Superseded above: an export
pass now computes the overlays over the whole square.)*

The basemap capture is also capped at 4,096 px, MapLibre's default canvas
limit. Headless Chrome refused an 8,192² WebGL canvas although
`MAX_TEXTURE_SIZE` said 8,192, and the 10 km export failed until then.

**Measured.** At 10 km around Xinyi: 1,345 building meshes (43 MB),
95,705 trees (27 MB), and about 220 MB zipped in all, mostly the two
GeoTIFFs; 26 s end to end, and every package passes `usdchecker`.

**Rules out.** Overlays beyond their near grid (the far grid's 8 m cells are
for display), and a sharper basemap at large sides (it would need a tiled
capture).

---

## 2026-09-30 — The scene exports as USD: one `.usdz` per layer, and a root that references them

**Decision.** The **Export USD** button writes the visible layers as OpenUSD,
in the browser, with hand-written writers (`src/lib/usd`, spec there). Each
layer builds its own package in its own `usd.ts`, from its own readings
(`treeOf`, `buildingHeight`, `rotationOf`, the ramps). The host builds one
`ExportFrame` and a `scene.usda` that references each package, and zips it
all. Settled with the spec:
- **What you see, not a re-derivation.** Current settings, sun time, mesh
  source and basemap. Only visible layers are written.
- **One frame for every file.** Z-up metres, origin at the map centre. The
  square is the direct-sun near grid's (`nearExtentM`, moved to `lib/tiles` so
  the host need not ask sunlight). A raster result of another view rejects as
  `stale`.
- **Per layer.** Buildings are one `Mesh` per feature, coloured as painted,
  keeping only the **footprints** that touch the frame. OpenMapTiles merges
  footprints into multipolygons, and keeping whole features dragged in
  buildings up to 3 km out. The basemap ground grows to cover every exported
  building (the buildings package's `extentM`); the raster quads stay
  frame-sized, since they have no data outside it.
  Trees are a `PointInstancer`, with model level 0 or the procedural forms and
  PNG textures (USDZ allows no WebP). The direct-sun and PET overlays are
  textured ground quads at 2 and 4 cm, with the GeoTIFF beside the package.
  The basemap is a hidden, top-down MapLibre capture without buildings or
  labels.
- **Guards loosened, by the spec.** The host may import `export…Usd` from a
  layer, and `lib/usd` joins the shared modules that import no layer.

**Why.** A DCC or simulation tool can light and render the scene, and a
consumer can swap or drop one layer's file without touching the others.
Browser-side keeps the one-reading-per-dataset rule; an offline tool would
re-implement forms, placement and the ramps.

**Rules out.** `.usdc`, animation over sun time, terrain, AO geometry, and
USD variants for the model ladder.

**Revisit if** consumers need binary files for size (a 2 km scene is about
160 MB, mostly the two GeoTIFFs), or if the overlay offsets z-fight in a
target viewer. With a 1 m near clip at 2 km, Hydra Storm bands them; a
tighter clip range is clean.

---

## 2026-09-29 — The portability rules are guarded by tests that read the source

**Decision.** The rules in `app/CLAUDE.md`, *Portability rules*, are enforced
by vitest where they can be, not only by review. Four guards were added
(mount spec, *Structural guards*):
- **a mount exposes exactly its members**, so a host cannot gain a setter to
  forward one layer's state into another;
- **the host constructs, wires and names nothing of a layer**: no layer
  class, DAG node or deps, no `addLayer`, paint bridge or `graph.add`, and
  its runtime imports from layers are an allowlist;
- **no layer imports another layer's `…Settings`**, which generalises AO's
  rule to every layer;
- **no runtime import cycle anywhere in `src/`.**

They join the guards the refactors already carried (`lib/tiles/structure.test.ts`:
no endpoint or city in a layer, no GL setup outside `ThreeLayer`, and no
shared module importing a layer). Each was checked against a planted
regression before it was kept.

**Why.** The refactors hold only if later changes respect them, and most of
the rules they rest on are invisible to `tsc`. The cycle case shows it: a
`mount.ts` ⇄ `index.ts` cycle type-checks cleanly and fails only at runtime.

**Rules out.** Loosening or exempting a guard to get a change through. That
is a spec change, with approval.

**Not guarded.** A host passing one mount's `probe` result into another's
`update`, since both members are allowed. It stays a review rule.

---

## 2026-09-29 — The layers name no city; the place is `src/place.ts`

**Decision.** What the app knows about where it is moved out of the layers.
- `src/lib/place` is generic. It holds `Place`, `Viewpoint`, and local time
  at a fixed UTC offset: `localDate`, `localMinutes`, `fromLocal`,
  `noonToday`, `offsetLabel`.
- The app's values are `PLACE` in `src/place.ts`: Taipei, UTC+8, the Xinyi
  home view, and the panel's 05:00–19:00.
- The sunlight layer loses its Taipei helpers and its default moment.
  `DEFAULT_SUNLIGHT_SETTINGS` has no `sunTime`, and the host supplies
  `noonToday(PLACE)`.
- Three dataset facts become descriptor fields: the record names, the
  records' `sourceKind`, and the tree fallback height (9.1 m, the
  inventory's measured median).

The contract is `src/lib/place/specs/spec.md`.

**Why.** After the source descriptors, the layers named no endpoint but
still named a city. None of it was how a layer works. Another city is now a
change to `src/sources.ts` and `src/place.ts`.

**Also decided.**
- **Fixed offsets, not DST-aware zones.** Asia/Taipei has had no daylight
  saving since 1979, so the helpers are exact here. A place that observes
  DST needs an `Intl`-based form.
- **`sourceKind` moves with the dataset.** GeoLibre acts only on specific
  values (`annotation`, `pmtiles-url`, `duckdb-query`, …), and ours are free
  labels.
- **Nothing visible changes.** Verified in the browser against the previous
  commit: the camera, status bar, time label and tooltip, date, slider range
  and `HH:MM +08` readout are identical.
- **A structure test** fails if a layer or shared module names the place in a
  quoted literal.

**Rules out, for now.** Making the species → form and species → α tables a
host input. They are keyed by Taipei's species names and are the one
Taipei-specific content left in the layers, but there is a single inventory
to design the seam against. **Revisit when** a second inventory is loaded.

---

## 2026-09-29 — The four three.js layers extend one `ThreeLayer` host

**Decision.** `ThreeLayer` (`src/lib/three`) is the base of `ThreeTreeLayer`,
`ThreeSunlightLayer`, `ThreeTemperatureLayer` and `ThreeAoLayer`.
- It owns the renderer's lifecycle: one per context, kept across `setStyle`,
  rebuilt on a new context (`contextChanged`), disposed at teardown.
- It owns the coalesced `idle` (`viewSettled`), `renderingMode: "3d"`, and
  `pass(fn)`, which runs `resetState()` before and after every block of
  three.js drawing.
- Its helpers are `projection(args, model)`, the one read of `mainMatrix`;
  `mercatorFrame(origin, metre)`; and `PREMULTIPLIED_OVER`.

The rules of 2026-09-22 (*`renderingMode: "3d"`*, *`mainMatrix`*) stand. They
now live in one module instead of four. The contract is
`src/lib/three/specs/spec.md`.

**Why.** Each class wrote the rules out for itself, and they had drifted.
Tree and sunlight reset state only before `render`, and the sunlight spec
already said "before and after each pass". Getting any of these wrong fails
silently.

**Also decided.**
- `render` and `prerender` stay in each layer. MapLibre gives every layer
  that *has* a `prerender` an offscreen pass (`hasOffscreenPass()` is
  `prerender !== undefined`), so the base defines neither. Tree has none, as
  before.
- The one behaviour change is that tree's and sunlight's `render` now also
  reset after drawing. It was verified in the browser: the direct-sun and PET
  GeoTIFF exports are byte-identical to the previous commit's, and so are the
  screenshots, whenever two runs load the same tiles.
- The base makes its renderer through an overridable `createRenderer`, so the
  lifecycle is tested with a fake renderer and no WebGL.

**Found while doing it.** The occluder count is not repeatable run to run:
the same code settles on 1,792 or 1,795 buildings for the same view, and the
exports differ accordingly. This predates the change. Hash comparisons are
therefore only meaningful between runs with the same count.

**Rejected.** *One renderer shared by all four layers.* Their render targets,
state and lifetimes differ, and one context-loss path would then take down
all four.

---

## 2026-09-29 — Ambient occlusion shades a `ShadedExtrusion`, not the buildings' settings

**Decision.** AO's record and mount take a `ShadedExtrusion` (`visible`,
`heightScale`, `minHeight`). The type is owned by AO and names the extrusion
it redraws and so must match. It replaces `Pick<BuildingSettings, …>` under a
field called `buildings`. The host maps its extrusion's settings onto it
(`useMapEngine`'s `shadedExtrusion`). AO's minimum-height check is now the
buildings schema's `meetsMinHeight`, the JS form of `minHeightFilter`, where it
used to be a hand-written `heightM < minHeight`.

**Why.** The portability half of this already came with the mounts and the
source descriptors. What remained was an interface phrased as a sibling's
settings, and a third copy of the height filter that nothing tied to the
other two. A test now evaluates `minHeightFilter` with MapLibre's
`featureFilter` against `meetsMinHeight`, and another fails if an AO module
imports another layer's settings type.

**Rules out.** AO reading any layer's settings. It may read the buildings'
**data** through their schema (`buildingTiles`, `meetsMinHeight`), because
the data is what it redraws.

---

## 2026-09-29 — Layers take their data sources as descriptors; one schema per dataset

**Decision.** No layer holds an endpoint.
- Where a dataset is served is a plain descriptor the host passes in:
  `TreeSource` (`tiles`, `sourceLayer`, zoom range, `bounds`,
  `attribution`) and `BuildingSource` (`tileJson`, `sourceLayer`,
  `attribution`). The app's values live in one file, `src/sources.ts`
  (`TREES`, `BUILDINGS`, `TREES_SURVEYED`).
- How a feature is read is the owning layer's `schema.ts`. `treeOf` is the one
  reading of a tree, shared by the meshes and the direct-sun layer.
  `buildingHeight` sits beside the extrusion's MapLibre filter and height
  expression.
- `TileStore` becomes generic: `new TileStore({ trees: treeTiles(TREES),
  buildings: buildingTiles(BUILDINGS) })`, read with `featuresOf(name,
  tile)`. `lib/tiles` imports nothing from `src/layers/`.

The contract is `src/lib/tiles/specs/spec.md`.

**Why.** Porting a layer meant editing constants inside it, and `lib/tiles`
imported from `layers/tree` and `layers/basemaps`, so the dependency pointed
the wrong way. Both reading rules were also written twice. Another city is now
a change to `src/sources.ts` alone, provided its data publishes the same
schema.

**Supersedes, in part.** 2026-09-22 *One OSM snapshot*: `buildings` no longer
imports `OSM_TILEJSON`. `src/sources.ts` builds `BUILDINGS` from basemaps'
`OSM_TILEJSON` and `OSM_ATTRIBUTION` and hands that one descriptor to the
extrusion, the sunlight store and the AO store. The snapshot is still one;
`sources.test.ts` asserts it.

**Found while doing it.** With no minimum height, the extrusion filter keeps a
footprint whose `render_height` is 0 or missing and draws it flat.
`buildingHeight` drops it. The difference is harmless: a flat footprint has
nothing to shade or occlude. It is pinned by a test that evaluates the filter
with MapLibre's own `featureFilter`, so it cannot widen unnoticed. Making the
extrusion drop those footprints too would change what the map shows, so that
would be its own spec change.

**Also decided.**
- Property names are part of the schema and not configurable. A mapping
  table would be a seam with one adapter.
- `@maplibre/maplibre-gl-style-spec` is declared as a dev dependency, pinned
  to the version `maplibre-gl` already installs, for that test (`STACK.md`).
- Two tests read the source tree (`lib/tiles/structure.test.ts`): no shared
  module in `src/lib` imports a layer, and no layer except basemaps holds a
  tile endpoint.

**Revisit if** a second dataset with a different schema needs to be read.
That is the second adapter that would justify a mapping seam.

---

## 2026-09-29 — Each layer mounts itself; upstream state travels through the DAG

**Decision.** Every layer with a custom (three.js) half exports a mount,
`mount<Name>(ctx, settings, hooks)`, from a `mount.ts` in its own folder. The
mount constructs the class, registers its paint bridge, adds its DAG node,
pushes non-GeoLibre settings when they change (`update`), re-adds the custom
layer after a style reset and returns the records (`prepareSync`), and tears
down (`dispose`). The contract is `src/lib/mount/specs/spec.md`.
`useMapEngine` becomes a host: it owns the map, the sync, the one graph, the
mount order and the stack order, and knows nothing layer-specific.
The DAG gains a node **state** (`setState`/`state`). Sunlight sets its state
on `sunlight.lpi`, and temperature reads it from there.
`ThreeTemperatureLayer.setUpstreamState` is gone.

**Why.** The goal is that a layer folder can be ported to another GeoLibre
application. Before this change, a layer's real interface was the ~250 lines
of engine glue for it. Any other host would have had to rediscover that glue:
re-adding on every `style.load`, routing visibility around the bridge,
forwarding sunlight's status. Forwarding status was also the alternative the
DAG entry below rejected, back in the code for one field.

**Supersedes, in part.**
- 2026-09-22 *The three.js tree rides in the same `sync()` call*, and
  ARCHITECTURE's "exactly two places touch the map". The custom layers are now
  constructed and added by their own mounts, not by `useMapEngine`. Its rule
  that opacity and visibility go through the paint bridge, never the UI,
  stands, and the mounts now register the bridges.
- 2026-09-29 *Derived layers go through a DAG*: "the engine adds the nodes".
  The host still owns the one graph, but each mount adds its own node.

**Also decided.**
- Overlay visibility, which sets demand, is applied in `update`, not
  `prepareSync`. `prepareSync` runs in stack order, sunlight before
  temperature, so doing it there would build sunlight's record before
  temperature's demand arrived.
- `buildings` gets no mount: it would only pass settings through.
- Record builders move to each folder's `records.ts`, so `mount.ts` and
  `index.ts` never import each other.
- The host skips `sync` when the records are identical to the last ones
  synced. `sync` re-applies every layer, and a sun-time step now reaches the
  host as a settings change that alters no record.

**Rejected.**
- *A mount that listens for `style.load` itself.* It works only if its
  listener runs before the host's sync, which depends on listener
  registration order.
- *A sibling `sunlight.state` node.* State changes happen inside sunlight's
  demand listener, where `publish` throws. `setState` is allowed there, as
  `clear` is.

**Revisit if** a host needs to unmount one layer from a live map, or mount one
twice. Both are out of scope for the mount spec.

---

## 2026-09-29 — The direct-sun overlay computes down to a 5° sun

**Decision.** `MIN_SUN_ELEVATION_DEG` drops from 10° to 5°, so the overlay and
the temperature layer built on it keep working into early morning and late
afternoon. The fetch margin follows the constant: the 150 m reach at 5° is
~1,714 m on every side, up from ~851 m.

**Costs.** About one more ring of z14 tiles around a mid- or high-zoom view on
first sight. At z12 the wider margin mostly falls outside the ±8 km far grid,
so the plan barely grows. Shadows at 5° are ~11.5× their occluder's height, so
the map is mostly shade near the cutoff.

**What would make us revisit it.** Tile counts overrunning the 256-tile cache,
or a need to go lower still: below a few degrees the margin grows without
bound and the far grid no longer contains a tall building's shadow.

---

## 2026-09-29 — The right column is gone; the camera is a status bar

**Decision.** The right sidebar (the Viewpoints and Camera cards) is removed.
The shell becomes the control column plus the viewport, with a 24px
full-width status bar at the foot. The bar reads latitude, longitude and
zoom, right-aligned, and nothing else. The coordinates go unlabelled, since
`25.0339° N` / `121.5645° E` name their own axis; only zoom keeps a label:
- **Bearing** is stated by the compass's label.
- **Pitch** has no readout and no slider; the map's right-/ctrl-drag sets it.
- **Attribution** keeps its plate over the map, not the bar.

The eight viewpoints are **removed**, not moved. `lib/viewpoints.ts` is
deleted. `HOME` stays in `useMapEngine.ts` as the initial camera. `flyTo` and
`setPitch` stay in the engine's return value with no caller, kept on purpose
for the next UI that wants them. This retires DESIGN.md's "Findable"
principle: the trees are found by zooming past z16, not by one click.

**Rejected.**
- *Viewpoints in a toolbar popover, or at the foot of the left column*:
  keeps a feature the user chose to drop.
- *Bearing and pitch in the bar*: the ask was coordinates and zoom. Bearing is
  already on the compass.
- *Attribution in the bar*: the plate works, and moving a licensing obligation
  is a change of its own.

**Revisit if** navigating to a known place becomes a task again (a search box,
a tour, a tree lookup). `flyTo` is already waiting for it.

---

## 2026-09-29 — Derived layers go through a DAG; PET is derived from LPI on the GPU

*Partly superseded by 2026-09-29 — Each layer mounts itself; upstream state travels through the DAG.*

**Decision.** A small pure graph (`src/lib/dag`) carries one layer's output
to another's. The first edge is `sunlight.lpi` → `temperature.pet`:
- **Pushing results.** When a node publishes, everything downstream of it
  is notified.
- **Pulling demand.** Demand flows the other way: a shown PET overlay makes
  the direct-sun layer compute even with its own overlay hidden.
- **Ownership.** The engine owns the one graph per map and adds the nodes.
  Layers never reference each other.

PET is affine in LPI, so the temperature layer runs **no pass and keeps no
texture of its own**:
- It samples the sunlight layer's render targets in its overlay shader,
  wrapped in `THREE.ExternalTexture`.
- `G0`, `Ta` and `V` are three uniforms.
- Probe and export go back through the sunlight layer's own readback, with a
  per-value transform.

**Also decided.** MapLibre skips `prerender` for a hidden layer. So a derived
layer's record is visible while its node is demanded. The overlay's drawn
visibility is set on the layer by `useMapEngine` before each sync, and the
paint bridge's `setVisibility` is a no-op for these two layers. Found in the
browser: routing visibility through the bridge left PET "computing…" forever
with Direct sun off. The PET colour scale is fixed (22–46 °C on the Taiwan
PET classes), not stretched to the current range.

**Rejected.**
- *The engine calls the temperature layer when the sunlight one finishes*:
  works for one edge, and needs new wiring for every derived layer after it.
- *A PET render target*: another 80 MB of GPU memory, for a value one
  multiply-add away from the LPI already there.
- *Reading LPI back to the CPU*: a 4096² readback on every sun-slider move.
- *Keeping the sunlight layer always visible to MapLibre*: a hidden,
  undemanded layer would keep running its `prerender`.

**Revisit if** a derived quantity stops being a per-texel function of its
inputs (a blur, a neighbourhood statistic, a time integral). That needs a
render target and a pass of its own, and a node that publishes a texture it
owns.

---

## 2026-09-24 — Building ambient occlusion is screen-space, from a redrawn G-buffer

**Problem.** MapLibre 6.10's `fill-extrusion` has no ambient-occlusion
property (that is Mapbox-only), and GeoLibre 3.0.0 exposes only the
`vertical-gradient` it hardcodes on. A custom layer cannot sample MapLibre's
depth buffer either, since the default framebuffer's depth is not a texture in
WebGL.

**Decision.** A new `ambient-occlusion` layer, a third three.js custom layer:
- It fetches the z14 building tiles itself, and redraws them into a
  half-resolution G-buffer (eye-relative position and normal, RGBA32F).
- It runs 16-sample hemisphere SSAO with a range check, then a 4 × 4
  depth-aware blur.
- It multiplies the result over the frame by **redrawing the prisms and a
  ground plane** with a polygon offset. The prisms test `LESS` and write depth,
  so a building repeated by the tile buffer darkens once. The ground never
  writes depth, so the direct-sun overlay still meets the ground's depth.
- It works from z14 up only. There MapLibre draws the same overzoomed z14
  tiles, so the redrawn prisms match the extrusions.
- It follows the display controls (exaggeration, min height, buildings
  hidden). It is decoration, not physics, unlike the direct-sun index.

**Also decided.** `TileStore`, the tile grid, the building triangulation and
the ground footprint moved from `sunlight/` into `src/lib/tiles/`, and the
store gained a per-source switch. Each layer keeps its own store instance: one
store has a single wanted set, so sharing would let one layer's plan cancel the
other's. The layer ships **on**.

**Rejected.**
- *Ground contact AO only* (a blurred footprint halo): cheap, but it cannot
  darken walls or inner corners.
- *Baked per-building AO* (one tone per building, from PostGIS): static, and
  it needs an infra pipeline.
- *A full-screen composite writing `gl_FragDepth`*: MapLibre gives 3D layers
  their own depth range, which `gl_FragDepth` bypasses.

**Revisit if** MapLibre gains a native extrusion AO, or exposes a sampleable
depth texture to custom layers. Either would remove the redraw. Revisit too if
the G-buffer's cost shows on low-end GPUs, where `AO_SCALE` is the knob.

---

## 2026-09-24 — The direct-sun overlay starts at z12, with a zoom-adaptive near grid

**Decision.** `SUNLIGHT_MIN_ZOOM` is 12. Below z15 the near grid is 4,096 m at
1 m cells, not 2,048 m at 0.5 m, in the same 4096² target. The footprint
**clips** distant canvas corners to the far grid instead of rejecting them.

**Why the grid adapts.** At z14 a flat view is ~4 km across and a pixel is
~4.3 m. A fixed 2 km near grid would leave three-quarters of the view on 8 m
cells, where small crowns vanish, with a seam at 2 km. At z12 (~17 m per
pixel) the 8 m far grid is finer than the screen, so no third level is needed.

**Why clip, not reject.** Rejecting corners beyond ±8 km is harmless at z16,
but at z12 every corner is ~11 km out. The footprint collapses to nothing and
84% of the view goes undrawn. Only the mirrored above-horizon points are
rejected.

**Measured**, per fresh page:

| view | tiles | trees | ready | download |
| --- | --- | --- | --- | --- |
| z12 flat | 81 | 154k | 3.8 s | 8.5 MB |
| z12 pitch 60 | 81 | 154k | 21 s | 13.5 MB |
| z14 flat | 9 | 62k | ~0.5 s | — |
| z14 pitch 60 | 35 | 141k | 0.8 s | 2.4 MB |

Rebuilds run 80–200 ms. Every ground point within ±8 km was covered at every
zoom tested.

The slow pitched z12 case is OpenFreeMap latency: single building tiles took up
to 5 s.

**What it rules out.** Below z12 a flat view outgrows the ±8 km far grid. A
pitched z12–13 view already shows the grid's square edge, and the ground beyond
it is not drawn. So the export stays the near grid, at most 4 km; a city-scale
GeoTIFF would be a batch job, not this overlay.

---

## 2026-09-24 — The direct-sun overlay fetches its own tiles, on two nested grids

**Problem.** Read from MapLibre's viewport tiles, much of the view is left
uncovered. At pitch 75 about 30% of the canvas lies outside a single 2 km grid.
At a 17° sun, 54% of even a flat view is hatched "incomplete", because the
occluders exist only in the viewport's tiles and a 150 m reach at 17° is 494 m.

**Decision.**
- **Two nested grids.** A far grid of 16 km at 8 m cells sits around the near
  grid.
- **The layer fetches its own z14 tiles.** It requests Martin's trees and
  OpenFreeMap's buildings for the visible footprint plus an 851 m margin on
  every side (the 150 m reach at the 10° minimum sun). It decodes them with
  `@mapbox/vector-tile` and caches 256 tiles per source.
- **Coverage is the set of fetched tiles**, drawn into a third channel of each
  target. Verified in the browser across pitch 0–85 and suns of 10–64°: every
  ground sample within ±8 km is covered, with none incomplete.

**Why not MapLibre's tiles, like the tree mesh.** Reading them back keeps the
app free of its own network code, and for this layer it makes correctness
impossible. The tree mesh keeps that design, because it only ever draws what is
in view.

**Costs, measured.**
- 160 MB of GPU memory for two targets.
- A 10 ms pass for both levels.
- A rebuild of ~30–40 ms per view change once tiles are cached. Buildings are
  triangulated once per tile, and without that it is ~110 ms.
- On first sight, 9–15 z14 tiles per source.

**Found on the way.** Above the horizon MapLibre's `unproject` returns a
mirrored point *behind* the camera rather than failing, which sent the fetch
plan south of a north-facing view. A ground point is accepted only if it
projects back onto its own pixel.

**What it rules out.** The overlay stops at ±8 km. Its far ground is 8 m cells,
where a small crown can be sub-cell and cast nothing. Export is the near grid
only. Revisit if a far-horizon analysis is ever wanted.

---

## 2026-09-24 — Direct sun is accumulated optical depth, drawn straight into a ground grid

**Decision.** The sunlight layer computes, per ground cell, `exp(−Σ τ)` over
every occluder the sun ray crosses (τ = −ln α). It does **not** use a shadow
map. One GPU pass shears every occluder vertex along the sun onto the ground and
rasterises it additively into a north-up half-float grid. Crowns are each
form's canopy hull, instanced; buildings are prisms at τ = 1000. Everything is
drawn double-sided at τ / 2.

**Why not a shadow map.** A depth map keeps only the nearest occluder, so it
answers "lit or not" and cannot multiply: two α = 0.5 crowns would read 0.5, not
0.25. Accumulating τ is the product, without 8-bit quantisation.

**Why a ground grid, not the light's view.** In the sun's own view a ground cell
stretches by 1/sin(el) along the azimuth — 5.8× at 10°. The shear writes
straight into a north-up grid, so every cell is the same size whatever the sun,
and the overlay and the export sample it without resampling.

**Why double-sided at τ / 2.** Every ray crosses a closed surface an even
number of times, so a convex crown contributes exactly τ with no assumption
about face winding under a shear and a mirrored Mercator axis.

**Why each form's canopy hull.** A crown is the convex hull of its form's
procedural canopy (`canopyHullOf(form)`, from the tree layer), normalised to
height 1, scaled by the surveyed height and yawed by the tree layer's own
`rotationOf(tree_id)`. So the shadow has the drawn crown's outline and faces
its way. It is a hull, not the canopy itself, because τ / 2 per crossing is
"once per tree" only for a closed convex volume. The canopy is overlapping
blobs and stacked cones, so drawn as-is it would count one tree two or more
times where they overlap, a darker core under a lone tree. The hull keeps the
outline and loses only the gaps between blobs and fronds, which α already
stands for. A symmetric proxy (an ellipsoid in the canopy's bounding box) was
considered: right in size, wrong in outline, and unable to face the way the
tree does. At 20–76 triangles a hull is also cheaper than a smooth ellipsoid.

**Checked.**
- **Unit tests:** every form's hull is closed, convex, contains every canopy
  vertex and fits the unit height, and a hull instance lands exactly where the
  tree layer's matrix puts the tree.
- **In the browser:** every probed lone-crown point reads 0.500 and every
  two-crown point 0.250. Around lone trees every sample reads 1, 0.5 or 0
  (buildings); the only 0.25s were all explained by a neighbouring 75 m "tree",
  one of the inventory's keyed heights. The two-level pass measured 4–9 ms.

**It ignores every display control.** Exaggeration, the kind filter, the mesh
source and layer visibility do not change a value. The glTF models' leaf
textures play no part either, because α already carries all of a crown's
porosity; letting the textures cast shade as well would count it twice.

**What it rules out.** Diffuse sky, terrain, path length through a crown, and
leaf-off (all in the spec's *Out of scope*). Concave crowns and frond gaps
casting their own shade, and modelled (glTF) trees casting their own shapes: a
shadow is always the form's procedural hull. An exact-silhouette variant (one
fragment per tree per texel, through a per-instance depth and a `NOTEQUAL`
test) would lift that, at the cost of a depth buffer per level. It also rules
out syncing the decorative tree and extrusion lights to the sun time; that is a
separate change to the tree layer. The α values are placeholders (0.5
everywhere) until real ones are supplied.

---

## 2026-09-24 — Cards state figures as stat lines, not prose

**Decision.** The Trees card's closing paragraph is gone. The number it carried
is now a `StatLine` — **Surveyed trees · 162,930** — at the head of the card's
readout block, from a new `TREES_TOTAL` in `src/layers/tree/constants.ts`.

**Why.** The paragraph buried a figure in four lines of prose, and its other two
claims (height comes from the survey; the mesh source changes a tree's look, not
its place or height) are properties of the layer that the spec already states.
The panel is an instrument: what it knows about the data it should say the way
the Camera card says latitude.

**Why the constant sits with the source contract.** `TREES_TOTAL` is a fact
about what `infra/` loaded, alongside the bounds and the zoom range, not about
what the layer draws. It counts the street and park open data only — `infra/`
decides how many custom rows exist and never tells the app — so the label says
*surveyed*.

**What it rules out.** The count is not live. It does not follow the kind
filter, and it is not the number of trees in view, which moves with the
viewport and with which tiles happen to be loaded. An in-view count would need
the mesh layer to report upward the way `modelStatus` does; that is the change
to make if the question ever becomes "how many am I looking at" rather than "how
big is this dataset". Revisit when `infra/` loads a newer extract — the figure
is then stale, and a stale figure stated confidently is worse than the
paragraph was.

---

## 2026-09-24 — Paper is the default basemap, and buildings are always flat

**Decision.** `BASEMAPS[0]` is now `positron` ("Paper"), so the app opens on a
pale ground, and `DEFAULT_BUILDING_SETTINGS.flatColor` moves with it to
`#d6d3cd`. The colour-ramp panel is removed: `paletteId` defaults to `null` and
nothing in the UI ever sets it, so every building is painted one flat colour.

**The ramp code stays.** `PALETTES`, `colorExpression` and the `paletteId`
branch of `buildingsLayer()` remain in the layer, specified and covered by
tests. What was removed is the control, not the capability.

**Why.** Two of the three ramps were tuned for a dark ground, and on Paper a
height ramp fights the basemap instead of reading against it. The ramp also
competed with the trees: with 162,930 trees drawing their own colours, a second
data colour over the buildings made the view harder to read, not richer. Flat
buildings in the basemap's own `buildingColor` give the trees the foreground and
keep the extrusions as shape rather than as a second chart.

**What it rules out.** There is no way to colour a building by height from the
interface, and no legend. Height is still readable — through extrusion itself,
the height-exaggeration slider and the minimum-height filter — but not as
colour. It also rules out the swatch-carrying variant of the segmented control
having any live use; the prop stays on the primitive.

**What would make us revisit.** A question that only colour can answer over the
building stock — age, use, a survey value — or a ramp designed for a light
ground. The layer is ready for it: set `paletteId` and the expression compiles.
Bringing the panel back means a spec change first, as this one had.

---

## 2026-09-23 — Modelled trees draw a numbered ladder of detail levels

**Decision.** A modelled form is a **ladder** of geometries numbered from 0.
Level 0 is the authored model at the plain name; every rung above it is a
decimated copy named for its number — `oak_tree.glb`, `oak_tree.L1.glb`,
`oak_tree.L2.glb` and so on. Rungs are built by `gltf-transform`
(meshoptimizer) at `--ratio 0.1 --error 0.15` with 128 px textures instead of
512. A tree draws the **lowest-numbered rung whose reach covers its distance
from the camera**; the last rung has no reach and catches everything beyond.
Today the ladder is two rungs, with level 0 reaching 300 m.

The ladder is **data**: `MODEL_LODS` in `models.ts` holds how far each rung
reaches, `LEVELS` in the prep script holds how each is built. Adding an L2 is a
row in each and no code change — nothing in the layer names a level, it indexes
one. The procedural source keeps its single level; it is ~130 triangles a tree
already.

**Why.** Instancing was working and was never the bottleneck. Measured over
Da'an, the modelled source drew 11,607 trees in **22 draw calls** and **95.2
million triangles a frame**, which took the map from 120 fps to 13. One mesh was
61% of it — oak_tree's canopy, 7,340 triangles against 7,866 instances, because
`spreading` is 46% of the inventory. These are hero assets, authored to look
right as one tree and carrying no LOD of their own. The earlier prep step
downscaled textures and never touched geometry, so the triangle load arrived
untouched.

With the ladder in place the same view draws **11.5 M triangles at 10.5 ms —
95 fps** (median of three fresh-page trials; a single reading of this is not
worth much, as one early one-off came back 40% slower and did not reproduce).

**What it rules out.**

- **The cheap distance metric is wrong and is not used.** Instance positions are
  already metres from the anchor, so `x² + z²` is free — and the anchor is the
  *viewport centre*. At this map's pitch the trees nearest the eye sit well in
  front of it, and they are the largest things on screen; ranking by anchor
  distance would hand them the decimated mesh and keep full geometry for the
  specks on the horizon. The camera's real position is derived instead, from
  public camera state (`getVerticalFieldOfView`, `getZoom`, `getPitch`,
  `getBearing`, canvas height) — **not** from `transform.cameraPosition`, which
  is `@internal`, nor `getFreeCameraOptions`, which MapLibre v6 removed. The
  derivation was cross-checked against MapLibre's own `cameraToCenterDistance`
  and matched exactly (1371 px).
- **Numbered levels, not `near` and `far`.** A two-value name is a two-value
  ceiling — in the file name and in the type behind it alike — and the next
  tier this map wants is the one it does not have yet. Renaming only the file
  would have left the ceiling one layer in, for whoever adds the third rung to
  unpick. The cost of avoiding it is an integer.
- **The whole ladder shares one `baseHeightM`, measured from level 0.**
  Decimation moves a bounding box slightly, so a rung measured on its own
  stands a fraction of a percent shorter and every tree would twitch as it
  crossed a threshold. `matchHeight` scales each rung to level 0's height at
  load. Invariant 19.
- **`weld` before `simplify` is load-bearing.** Sketchfab exports carry split
  vertices and meshoptimizer will not collapse an edge across one. Unwelded,
  oak_tree's leaves obeyed the ratio (7,340 → 673) while its trunk did not move
  at all — 1,024 before and after, at every ratio tried. Welded, the same
  command reaches the target on every primitive: 8,364 → 775, a 10.8× cut.
- **Three models are topology-limited and stay that way.** `beech_tree` 4.1×,
  `spruce` 6.5×, `date_palm` 2.2× — identical at `--error` 0.15, 0.3 and 0.6,
  with `--lock-border false` already the default. Their foliage is disconnected
  cards. The error bound was not raised on the strength of looking like it might
  help.
- **Level 0 draws very few trees, and widening its reach changes that
  slowly.** At the shipped 300 m: 34 of 11,607 trees at z17.2/pitch 65, 151 of
  9,293 at z20/pitch 70. At 150 m it was 0 and 31 — so tripling the reach bought
  34 and 151 trees and cost 1% and 6% of frame time (10.4 → 10.5 ms and
  8.3 → 8.8 ms). The frustum is deep and most of what is in it is far, so reach
  buys detail slowly and costs slowly; the number is a comfortable choice rather
  than a knife edge. It does still mean 6.3 MB of level-0 models exist to draw a
  couple of hundred trees at a time.
- **A build-time dependency on `@gltf-transform/cli`**, shelled out to from a
  Python script. Mixed, and deliberately outside `npm run build`: the input
  changes about never, and the alternative is a mesh toolchain in every
  `npm install`.

**What would make us revisit.** Models authored with their own LODs, which would
retire the decimation step. Or impostors — a billboard rung beyond a few hundred
metres would cut the remaining 11 M triangles by another order of magnitude, and
is now an `L2` row rather than a redesign, which is the point of numbering them.

---

## 2026-09-23 — Each tree's rotation is hashed from its `tree_id`

**Decision.** Every instance is yawed about the vertical by an angle in
`[0, 2π)` returned by `rotationOf(treeId)` in `src/layers/tree/placement.ts` —
FNV-1a over the id's UTF-16 code units, then murmur3's `fmix32`, scaled to a
turn. The layer does not call `Math.random`, anywhere (invariant 18). Yaw only:
no pitch, no roll.

**Why.** Without rotation a street of 榕樹 is one mesh stamped forty times at
forty spacings, and the repetition reads as a rendering artefact rather than as
a row of trees. The angle has to be *stable* rather than merely varied, and for
a stronger reason than reproducibility across launches: the mesh refresh runs on
`idle`, so a drawn angle would make every tree in view visibly spin while
panning.

`tree_id` is the seed because it is already the layer's answer to *which tree is
this* — instances are deduped by it, and it is published as a tile property for
that reason. It also makes the angle a property of the tree rather than of the
geometry, which is what keeps a source switch from re-orienting the city;
invariant 13 was extended to say so.

**What it rules out.**

- **No `Math.random`, and no seeded-PRNG dependency either.** The arithmetic is
  written out because the *exact* constants are the contract: changing them is
  not a refactor, it reshuffles every tree in Taipei. `placement.test.ts` pins
  three angles to five decimal places to make that concrete rather than
  aspirational.
- **Plain FNV-1a was not good enough, and the reason is specific to this data.**
  The inventory's ids are sequential — `BT0015000001`, `BT0015000002`, … — and
  one street's trees carry consecutive ones. Two ids differing by 1 leave FNV-1a
  differing by exactly one multiple of the prime, 0.39% of a circle: measured on
  the real ids, consecutive trees came out **1.4° apart** (106.8°, 105.4°,
  104.0°, …). The hash meant to remove the repetition reintroduced it. Hence the
  `fmix32` finalizer, which took the mean gap between consecutive trees from
  16.6° to 96.7° (90° is what independent angles would give).
- **A uniformity test would not have caught that**, which is why the test suite
  does not rely on one. Plain FNV-1a already spread 20,000 ids evenly across
  eight octants; the defect was *local correlation* between neighbouring ids,
  invisible to a histogram. `placement.test.ts` therefore measures the angular
  gap between consecutive ids and asserts a floor on the mean.
- **Orientation is only as stable as `tree_id`.** If `infra` reloads and a row's
  id changes, that tree re-orients. Honest: the layer has been told it is a
  different tree.
- **No lean.** Pitch and roll are not modelled because the survey does not
  record them, and inventing one would be inventing data — the same rule that
  governs a `NULL` height.

**What would make us revisit.** A survey field that actually records orientation
or lean, which would replace the hash with data for the rows that have it. Or
per-form variation beyond yaw — a modest per-tree scale jitter is the obvious
next increment and would hash from the same id, but it fights the rule that a
tree's drawn height is its surveyed height, so it has not been taken.

---

## 2026-09-23 — A second mesh source: per-form glTF models, switchable

**Decision.** The mesh half can draw from **two** sources, chosen by
`TreeSettings.meshSource` and a two-segment control in the Trees panel. The
`"procedural"` source is the eight shapes `formGeometry.ts` builds and is the
default. The `"model"` source loads one authored glTF per form from
`public/models/trees/`. Seventeen CC BY 4.0 models by Sketchfab's `evolveduk`
are served; `FORM_MODELS` in `src/layers/tree/models.ts` names eight of them and
the other nine are a shelf for retuning the table.

**Why.** The entry below predicted this: form is the axis that turns a
per-species asset problem (471) into a per-form one (8), and at eight the swap
is cheap. It turned out cheap enough that it did not have to be a swap at all —
keeping both sources and letting the panel choose costs one setting and one
branch, and the comparison is worth more than either source alone. The
procedural source is also the one that survives a missing file, a clone without
Git LFS, and a first paint; making it the default means the app still fetches
nothing until someone asks it to.

**What it rules out, and what it reverses.**

- **"No glTF, no loader, no asset" is no longer true of the layer** — only of
  its default source. The entry below is superseded on that clause alone; its
  reasoning about *per-species* assets stands entirely, which is why the models
  are indexed by form and there are eight of them.
- **The "two shared materials" rule is gone**, replaced by a **material
  registry**. Sixteen procedural meshes could share one bark and one canopy
  material; eight models bring twenty-odd of their own, authored by someone
  else. So the constraint moved from *how many* materials exist to *where they
  are*: `setOpacity` iterates the registry, and a mesh drawn with a material not
  in it silently ignores GeoLibre's paint bridge. That failure looks like a
  rendering bug and is a contract bug, which is why it is now invariant 14.
- **The layer now fetches.** Opting into the modelled source makes `GLTFLoader`
  pull eight files. `DESIGN.md` and `STACK.md` are amended rather than quietly
  left wrong. Nothing was added to do it — `three` already ships the loader.
- **Three attribution obligations, one of them conditional.** The models are CC
  BY 4.0 and the credit shows only while they are drawing.
  `stylized_tropical_pack.glb` arrived with the set under the Sketchfab Standard
  License and is **deliberately absent**: that licence does not permit
  redistributing the model file, and `public/` is downloadable by definition. A
  test asserts every served `.glb` declares CC-BY, so re-adding it fails
  `npm test` rather than shipping.
- **Binary assets in the repo, through Git LFS**, and a manual Python prep step
  outside `npm`. The originals are 124 MB of uncompressed 1024² PNG textures;
  prepared they are 11.6 MB, of which a session loads 6.3 MB. A tree is tens of
  pixels wide at z16, so the discarded half of that resolution was never
  resolved.
- **`columnar` draws as bamboo**, and the entry below criticises this very
  library for shipping a bamboo model for an inventory with no bamboo in it.
  That criticism was about *taxonomy* and still holds — nothing here claims
  Taipei has bamboo. It is the asset-side application of the rule that already
  governs the class names: a form is a silhouette, and bamboo is the only
  candidate in the set that is narrow with foliage to the ground, which is what
  福木 and 龍柏 look like from across a street. Two other rows are approximate
  for the same reason and the spec names all three.

**What would make us revisit.** A set of models that actually matches a
subtropical East Asian inventory — at which point the contested rows
(`palm-fan` served by a feather palm, `tiered` served by a flat umbrella) get
replaced and `FORM_MODELS` changes with no spec change, because the table is
data. Or evidence that nobody uses the toggle, in which case one source should
win outright rather than both being carried.

---

## 2026-09-23 — Trees are drawn by silhouette, not by species

> **Superseded in part** by the entry above: the builders are no longer the
> layer's only mesh source. Everything here about *per-species* assets, and
> about naming classes for shape rather than taxon, stands.

**Decision.** The mesh half draws one of **eight** shapes instead of one. Seven
are named for a silhouette — `spreading`, `upright`, `tiered`, `columnar`,
`conic`, `palm-feather`, `palm-fan` — and the eighth, `generic`, is the shape
the layer drew before. A hand-written table of 100 species in
`src/layers/tree/forms.ts` maps species → form and covers 95.02% of the 162,930
surveyed trees; everything else, including every unrecognised custom drop-in,
draws `generic`. The builders stay procedural: no glTF, no loader, no asset.

**Why.** Per-species geometry was the spec's stated extension point and is not
reachable: the inventory names 471 species, and the model library that prompted
this (Sketchfab's `evolveduk`, 33 stylised models) is temperate-European and
desert-tropical against a subtropical East Asian inventory. Cross-checked, it
offers an exact genus match for 3.5% of the trees and a defensible stand-in for
another 28%, and has no counterpart at all for 茄苳, 樟樹, 臺灣欒樹, 黑板樹 or
白千層 — five species that are a quarter of Taipei's canopy between them. It
also contains a "bamboo" model for an inventory with no bamboo in it: 竹柏 is a
podocarp and 竹蕉 is a *Dracaena*.

Form is the axis that makes the problem finite. It is also what makes the glTF
swap tractable *later* — eight assets rather than 471 — so this is the cheap
step that does not foreclose the expensive one.

The classes are named for shape and never for a taxon, because the data punishes
taxonomic naming: 福木 is a broadleaf that is `columnar`, 竹柏 and 羅漢松 are
podocarps that are also `columnar`, and 楓香 sits in `upright` beside 青楓
without being an *Acer*. A class called `cypress` would have to lie about three
of those.

**What it rules out.** `spreading` and `upright` are 75% of the inventory, so
the map's character is still set by two shapes; this buys the silhouettes that
read as Taipei, not botanical accuracy. The table is a judgement, not a
derivation — a wrong row is a wrong shape on the map and an error nowhere else,
and three assignments are contested in the spec by name (楓香, 木棉, 阿勃勒).
Species keys are matched exactly, with no normalisation, so a supplier whose CSV
spells 臺灣欒樹 with 台 gets `generic` silently. Sixteen `InstancedMesh`es now
exist where two did, which is why they are allocated lazily and grown by
doubling rather than each being sized for `MAX_INSTANCES`; the cull stays global
and runs *before* the split by form, or a palm-lined street would evict the
banyans behind it.

`TREE_BASE_HEIGHT_M` is gone with it. Each form's base height is measured from
its built geometry, which incidentally fixed a silent error: the constant said
13 m for a mesh that stood 12.23 m, so every tree in the city had been drawing
about 6% short of its surveyed height.

**Revisit when.** A model library exists that actually covers subtropical East
Asian street trees, or the 1,500 trees of a single dominant species in one
district justify modelling that species alone. Splitting `spreading` — a vase
榔榆 against a dense 芒果 — is available without revisiting any of this.

---

## 2026-09-23 — `vitest` is the test runner

**Decision.** `vitest` is a dev dependency, `npm test` runs it, and tests live
beside the code as `<module>.test.ts` inside the layer folder. No jsdom, no
browser mode, no headless GL.

**Why.** The repo has asked for a test with every change since it started, and
had nowhere to put one; the form classes are the first change where the
untestable excuse ran out, because a species → silhouette table is pure data and
a geometry builder is a pure function of no inputs. `vitest` costs nothing here:
it reuses the existing Vite config and TypeScript setup, and `tsc -b` already
covers the test files because `tsconfig.json` includes all of `src`.

Restricting it to what is pure is the point rather than a limitation. The tests
that matter assert the things a reader cannot check by looking — that the
silhouette classes actually have the silhouettes they promise (`spreading` is
wider than tall, `tiered` leaves real gaps, the palms have bare trunks), and
that each form's declared height is the height its geometry actually has.

**What it rules out.** Nothing in `treeLayer.ts` itself is covered: the GL
context, the `querySourceFeatures` read-back, the paint bridge, the projection
matrix and the style-load cycle remain browser-verified, and `npm test` passing
says nothing about them. Adding jsdom or a headless GL harness to reach them is
a separate decision, and a much larger one — it would make the runner something
the project maintains rather than something it uses.

**Revisit when.** A bug lands in the instancing or the refresh path that a unit
test could have caught. That is the evidence that would justify the harness this
decision declines.

---

## 2026-09-23 — Neither surveyed measurement has an upper bound

**Decision.** `trees.height_m` and `trees.diameter_cm` are kept whenever they
are positive. The `(0, 40]` and `(0, 400]` ranges that `01_schema.sql` enforced
and `02_load.sql` applied are gone; only a zero or negative value still becomes
`NULL`. This supersedes the cleaning rules introduced with the tree layer.

**Why.** The 40 m cut was calibrated on the two values that are obviously junk —
2023.0 in the street file, a survey year typed into the height field, and 797.0
in the park file — but it could not tell those apart from a genuinely tall tree,
so it took 22 rows with them. Discarding a real height is the more expensive
error: a `NULL` renders as the 9.1 m median and reads as ordinary, whereas an
absurd spike reads as bad data at a glance and points at the row that needs
fixing upstream. The threshold also could not survive contact with drop-in data,
where the plausible range is whatever the supplier's trees happen to be.

Diameter's ceiling was the same bet at a twentieth of the stakes: it discarded
two rows, the park file's 468.8 and 2637.0, and a 26 m-wide trunk announces
itself without a constraint's help. Its `> 0` floor was kept, and is the reason
this is a decision about ceilings rather than about cleaning: 9,319 rows record
a diameter of exactly `0`, which is a blank field, and admitting those would
change what the column means rather than merely widening it.

**What it rules out.** The map now draws a 2,023 m and a 797 m tree, and the
mesh half keeps the **tallest** instances when it exceeds `MAX_INSTANCES`, so
those two are the rows least likely to be culled — they are permanent fixtures
of any view that contains them. Anything wanting a bounded height range (a
colour ramp keyed to height, a height histogram, an auto-fitted camera) must
clamp for itself rather than trusting the column. Rows with a `NULL` height fall
from 78 to 56; rows with a `NULL` diameter from 9,321 to 9,319.

**Revisit when.** Per-row provenance exists — a way to say *this* value is a
keying error without also indicting every tall tree. A confidence column, or a
correction file under `data/custom/`, would let the junk be nulled by name
instead of by threshold, which is the thing a threshold was standing in for.

---

## 2026-09-23 — Custom tree data is a third `kind`, not a second source

**Decision.** Trees that are not the city's open data — anything dropped into
`infra/data/custom/` as `TreeID,TreeType,Diameter,TreeHeight,LAT,LON` — load
into the same `trees` table with `kind = 'custom'`, and reach the app through
the same Martin source, the same tile URL and the same properties. The app gains
one union member, one colour and one segment in the Tree kind control. It gains
no second source, no second GeoLibre record and no code path of its own.

**Why.** A custom tree is the same object as a surveyed one: a point with a
species, a height and a diameter. The parts of the layer that are hard — one
source feeding two renderers, dedup by `tree_id`, the paint bridge, the bounds
and zoom floor — are indifferent to where a row came from, and duplicating them
for a second source would double the surface while changing nothing on screen.
`kind` already existed as the discriminator for exactly this reason.

**What it rules out.** Custom rows carry no district, place or survey date —
the drop-in schema has no columns for them — so `district` lost its `NOT NULL`
and a NULL district is now how a custom row is recognised. Per-dataset styling,
per-dataset visibility and per-dataset attribution are all out of reach without
revisiting this: there is one `custom` bucket, not one bucket per file.

Two couplings are accepted rather than solved. `TREES_BOUNDS` is still a
hand-measured constant, so custom trees outside it render nothing until it is
widened — `infra`'s load prints the extent per kind so the cause is visible.
And `TreeKindFilter` in `index.ts` is still mirrored by `TreeKind` in
`treeLayer.ts`, so a fourth kind means editing both.

**Revisit when.** A drop-in needs its own colour, its own toggle or its own
attribution line — at that point `kind` is being asked to carry dataset
identity, which it cannot, and the right move is a `source` column with the
filter driven from the loaded values rather than from a hardcoded union.

---

## 2026-09-22 — Tree data from local PostGIS + Martin, read back from MapLibre's own tiles

**Decision.** Taipei's 162,930-tree inventory is loaded into PostGIS and served
as vector tiles by Martin (`infra/`). The tree layer consumes it as **two**
GeoLibre records from **one** source: `tree-points`, an ordinary `vector-tiles`
record drawing circles city-wide from z14, and `tree-mesh`, the existing
external-native three.js record drawing instanced geometry in the viewport from
z16. The mesh half fetches nothing — it reads the tiles MapLibre already parsed,
via `querySourceFeatures`.

**Why.** 163k trees cannot all be three.js meshes, and circles alone waste the
surveyed heights. Two renderers over one source means the views cannot disagree,
and — the point that decided it — the app still makes **no `fetch()` of its
own**: no async state, no loading or error paths, no CORS surface beyond the tile
URL, despite now having a backend.

**What it rules out.** The app does not talk to Postgres, does not hold a second
endpoint, and does not gain a data-fetching layer. `source.tiles` is used rather
than Martin's TileJSON, whose tile URL is absolute and would bypass the Vite
proxy. And the two records are **not** independent: hiding `tree-points` would
starve the mesh layer of data, so it stays visible at zero opacity instead. That
coupling is the price of the design and is recorded as an invariant in the spec.

**What it reverses.** The tree layer was a single procedural tree at a hardcoded
coordinate, deterministic across reloads. The mesh *shape* is still
deterministic; the *scene* is not — it depends on the viewport. `TREE_LOCATION`
is retired and `TreeSettings.height` (absolute metres) becomes `heightScale`,
because an absolute height is meaningless once every tree carries its own.

**Revisit when.** The inventory needs per-species geometry (glTF), or a second
dataset wants the same treatment and the points/mesh pairing is worth extracting
into something reusable. Also if Martin ever has to be reachable from anywhere
but a developer's machine — none of this considers auth, caching or uptime.

## 2026-09-22 — Split the repo into `app/` and `infra/`

**Decision.** The Vite app moves from the repo root into `app/`, taking its
`ai/` documentation set with it, and a sibling `infra/` holds the local data
stack and the raw open-data extracts it loads. `CLAUDE.md` splits in two: the
root file carries the rules that govern every package (spec first and approved,
no spec/code drift, tests, docs current), `app/CLAUDE.md` carries the
layer-specific mechanics. The root `README.md` stays at the root and describes
both.

**Why.** The app is about to consume data from a PostGIS + Martin stack we run
ourselves. That stack is not a dependency of the app in any npm sense and must
not become one — but it does need a home, a schema, a loader and its own
documentation. Leaving the app at the root would have forced the backend to
either live inside the frontend package or float in an unnamed sibling
directory. Naming both packages makes the boundary explicit.

**What it rules out.** No workspaces and no root `package.json`:
`app/package.json` remains the only one, and every npm command is run after
`cd app`. `app/` must never import from `infra/` — it reaches the data over HTTP
like any other tile source, so the app still runs, minus those layers, with
nothing else running. This is what keeps `infra/` optional rather than required.

**What did not change.** No behaviour, and no build configuration.
`tsconfig.json` includes only `["src", "vite.config.ts"]` and `vite.config.ts`
holds no paths, so the move was six `git mv`s and nothing else. The three
load-bearing MapLibre worker settings are untouched.

**Revisit when.** A second frontend appears, or `infra/` grows something the app
genuinely needs to import (generated types from the schema would be the likely
trigger). At that point workspaces stop being overhead and start paying for
themselves.

## 2026-09-22 — Adopt the slate/blue desktop-tool visual language

**Decision.** Replace the app's visual system with the one described in
`new_visual_design.md`: a neutral slate palette on a `#14161a` ground, **one**
blue accent (`#2c66c9`), flat opaque cards on a 4/6/8/999 radius scale, the
system font stack with no web fonts, an 11/12/13/15px type scale, and a
three-column shell (36px top bar, 340px controls, viewport, 340px sidebar) in
place of chrome floating over a full-bleed map. Recorded in full in
[VISUAL_DESIGN.md](VISUAL_DESIGN.md).

**Why.** The app is a tool for judging a 3D scene, and the previous system — a
tinted instrument panel with a vignette, film grain, a 58px display wordmark and
staggered panel entrances — competed with the thing being judged. The new
language also brings a semantic discipline the old one had no room for: a
bright-on-dark badge pattern, a red/amber banner pair that distinguishes *empty*
from *incomplete*, and the rule that state is never carried by colour alone.

**What it reverses.**

1. **The chrome accent no longer tracks the basemap.** `--accent` was set per
   basemap so the interface re-tinted with the map. A single stable accent is
   what makes the semantic set mean anything (blue = active, green = fine, amber
   = not what it looks, red = broken), and the accent now holds structural roles
   — selection border, selected-row ground, checkmark column — that must survive
   a `setStyle()` teardown. The basemap's colour identity stays in the map, as
   `buildingColor`.
2. **Web fonts come out** of `index.html`; zh-TW now resolves through PingFang TC
   / Microsoft JhengHei in the system stack.
3. **Radius everywhere**, replacing a deliberately zero-radius interface.
4. **Opaque columns beside the map** rather than translucent panels over it —
   `backdrop-filter`, the vignette and the grain are removed, and decorative
   motion goes with them.

**Resolved with approval.** `accent` is **removed** from `Basemap`, from all four
catalogue entries and from the basemaps spec, which previously described it as
"the tint the custom chrome adopts, so the UI tracks the map". A basemap's colour
identity now reaches the app only as `buildingColor`.

**Status.** Landed. `src/styles.css` is rewritten, `src/App.tsx` restructured
into the three-column shell, `index.html` drops the web fonts, `ui/Panel.tsx`
carries the new primitives and `ui/LayerMenu.tsx` is new. Verified in a browser
at 1440px and 820px: layer sync live, the three.js tree still rendering and
correctly occluded after a full `setStyle()` teardown to another basemap.

**Outstanding.** The tree's hemisphere ground colour is the one thing the new
language condemns that this change did not fix — it alters rendered output, so it
needs a tree-spec amendment first. See `VISUAL_DESIGN.md`.

---

## 2026-09-22 — `ai/` docs live beside the specs, not inside them

**Decision.** Orientation documentation (`DESIGN`, `ARCHITECTURE`,
`CONVENTIONS`, `DECISIONS`, `WORKFLOWS`, `STACK`, `VISUAL_DESIGN`) lives in a
top-level `ai/` folder. Each layer's `specs/spec.md` remains the source of truth
for that layer's behaviour and is not duplicated here.

**Why.** The specs answer "what must this layer do"; they are the wrong place
for "why is the repo shaped like this" or "how do I run the thing". Mixing the
two makes the spec unreliable as a contract.

**Rules out.** Restating layer contracts in `ai/`. When the two disagree, the
spec wins and the `ai/` doc is the bug.

---

## 2026-09-22 — Every layer, plugin, or extension is a folder with a spec

**Decision.** `src/layers/<name>/` with a mandatory `specs/spec.md` and an
`index.ts` as the sole entry point. Adding a layer means adding a folder, never
a file in `src/lib`. `src/lib` is reserved for the shared engine (`useMapEngine`)
and its data (`viewpoints`).

**Why.** The app's whole subject is *layers*. Filing them as loose modules made
the boundary between "thing GeoLibre renders" and "app plumbing" invisible, and
left their contracts undocumented.

**Rules out.** Cross-folder deep imports. `buildings` may import
`../basemaps` (its `index.ts`) but not `../basemaps/something-internal`.

**Revisit when.** A layer grows a second consumer that needs internals — that is
a signal to promote the shared piece to `src/lib`, not to loosen the rule.

---

## 2026-09-22 — `basemaps` is an extension, not a layer

**Decision.** `basemaps` lives under `src/layers/` and carries a spec, but
produces no `GeoLibreLayer` record. It owns the MapLibre style the GeoLibre
layers are synced into and conditions it (`hideBasemapBuildings`,
`firstLabelLayerId`, `anchorUnderLabels`).

**Why.** It is the only module besides `useMapEngine` that legitimately touches
the map. Giving it a folder and a spec makes that exception explicit and
auditable rather than accidental.

**Constraint it carries.** Nothing in it may mutate a layer whose id starts with
`layer-` — that prefix is GeoLibre's.

---

## 2026-09-22 — The three.js tree rides in the same `sync()` call as the buildings

*Partly superseded by 2026-09-29 — Each layer mounts itself; upstream state travels through the DAG.*

**Decision.** The tree is a `GeoLibreLayer` record on GeoLibre's external-native
path (`metadata.customLayerType: "threejs"`, `nativeLayerIds`,
`paintMode: "plugin"`), synced as `sync([buildings, tree])`. Visibility and
opacity reach three.js through `setExternalNativePaintBridge`; height does not,
because height is not a GeoLibre concept.

**Why.** The alternative — adding the custom layer beside GeoLibre and managing
its stacking by hand — would have proved nothing. The point of the app is that a
foreign renderer can be a first-class member of the layer list.

**Rules out.** Calling `tree.setOpacity` / `setVisibility` from the UI directly.
Those two must go through the bridge.

**Cost.** `map.setStyle()` destroys custom layers and GeoLibre only *moves*
native layers that already exist, so the custom layer must be re-added on every
`style.load`. That is now an invariant of the engine.

---

## 2026-09-22 — `renderingMode: "3d"`, sharing MapLibre's depth buffer

**Decision.** The custom layer declares `renderingMode: "3d"` so the OSM
extrusions occlude the tree rather than the tree always drawing on top.

**Evidence.** From bearing 180°, the tree's visible area drops 93% with
buildings on versus off. Losing that is a regression, not a style change.

**Cost.** Two rules follow from sharing one GL context: materials must be
`premultipliedAlpha: true` (MapLibre blends with `ONE, ONE_MINUS_SRC_ALPHA`), and
`renderer.resetState()` must run every frame with `autoClear = false`.

---

## 2026-09-22 — Project the tree with `defaultProjectionData.mainMatrix`

**Decision.** In `render(gl, options)`, use
`options.defaultProjectionData.mainMatrix` — the matrix taking unit Mercator
coordinates to clip space — and multiply it by a model matrix built from
`MercatorCoordinate`.

**Why it is worth an entry.** MapLibre v6 no longer passes the bare matrix that
every v2/v3-era three.js recipe destructures, and
`modelViewProjectionMatrix` is a *different world space*: using it puts the mesh
far outside the frustum **with no error of any kind**. The failure mode is a
silent blank map, so the wrong choice is easy to make twice.

---

## 2026-09-22 — Colour and the min-height filter read unexaggerated height

**Decision.** `heightScale` is applied only via
`style.extrusionHeightScale`. It must not appear in the colour expression or in
the filter, both of which read `["to-number", ["get", "render_height"], 0]`
directly.

**Why.** Exaggeration is a viewing aid. If it leaked into colour, the ramp would
lie about how tall a building is; if it leaked into the filter, "min height 30 m"
would mean something different at every exaggeration setting.

---

## 2026-09-22 — Buildings draw above the basemap labels by default

**Decision.** `createLayerSync` appends to the top of the stack and that is kept
as the default. The `labelsOnTop` setting opts into calling `anchorUnderLabels`
after each sync.

**Why.** Labels styled for a dark ground are unreadable over lit building faces.
The common case should look right without a control.

**Alternative rejected.** Asking GeoLibre for an insertion point — the sync API
does not offer one, and re-anchoring after the fact is honest about that.

---

## 2026-09-22 — One OSM snapshot for ground plane and extrusions

*Partly superseded by 2026-09-29 — Layers take their data sources as descriptors.*

**Decision.** `OSM_TILEJSON` (`https://tiles.openfreemap.org/planet`,
OpenMapTiles schema, no API key) is owned by `basemaps` and imported by
`buildings`. Attribution (`OSM_ATTRIBUTION`) travels with it.

**Why.** Basemap and buildings can then never disagree about where a building
is. A second source would also mean a second attribution obligation.

**Obligation.** MapLibre's `AttributionControl` is disabled
(`attributionControl: false`), so the app's status bar **must** render
`OSM_ATTRIBUTION`. Removing it is a licensing regression.

---

## 2026-09-22 — Two MapLibre worker settings, kept deliberately

**Decision.** Keep `optimizeDeps.exclude: ["maplibre-gl"]` and
`worker.format: "es"` in `vite.config.ts`, and set
`maplibreConfig.WORKER_URL` from `maplibre-gl-worker.mjs?worker&url` at module
scope in `useMapEngine.ts`. Also `resolve.dedupe` for `maplibre-gl`, `react`,
`react-dom`.

**Why.** MapLibre resolves its worker as a sibling of its own module URL. Vite's
pre-bundler rewrites the module into `.vite/deps` without copying the worker
(dev 404), and in a production build the dynamic path means Rollup emits no
worker asset at all. Either way: no tile is ever parsed, and the map is a black
rectangle with a clean console. `dedupe` guarantees GeoLibre's sync and the map
instance come from the same copy of the library.

**Revisit when.** MapLibre ships a worker resolution that survives bundling.
Until then, treat these three lines as load-bearing.

---

## 2026-09-22 — Headless GeoLibre, hand-built chrome

**Decision.** Depend on `@geolibre/map` + `@geolibre/core` only. No React
bindings, no Zustand store, no Cesium, no GeoLibre controls, and no MapLibre
`NavigationControl`. The entire interface is hand-written against
`src/styles.css`, with no component library.

**Why.** The claim being demonstrated is that the engine is usable headlessly.
Bundled chrome would blur it, and a UI kit would make the app about the kit.

**Cost.** Panel, Slider, CheckboxRow, Segmented, the compass and the layer menu
are maintained by hand. Accepted.
