# Gaussian splat layer — spec

> **Revision 23 (Spark gets a `THREE.PerspectiveCamera`, so its LoD stops
> refining splats already smaller than a pixel) — approved 2026-12-09,
> implemented; the browser measurement is still to do;** see *Changes in
> revision 23*.
>
> **Status: approved 2026-10-20, implemented. Revision 22 (the desktop
> page pool grows to 512 pages, the drawn captures' roots may take 0.3 of
> it, and the budget scale starts at the platform's, 2 on desktop and 1 on
> mobile: `lodSplatScale` may be `null`, `SplatStatus` gains
> `platformScale`) — approved 2026-12-10, implemented; see *Changes in
> revision 22*.**
> Revision 21 (the loading
> indicator stays up until Spark's LoD has settled, reading `· refining`
> after the last page arrives, and names how many pages the view would want
> beyond the pool; `PageCount` gains `requested`, `SplatStatus` gains
> `refining`; amended: `refining` also holds until `requested` has not
> changed for `SPLAT_REQUESTED_HOLD_MS`, 3 s) — approved 2026-12-10,
> implemented; the hold approved 2026-12-10, implemented;** see
> *Changes in revision 21*.
> Revision 20 (a loading
> indicator over the viewport: the page pool's resident and wanted pages for
> the current view, as a percentage and as `resident/wanted`; `SplatStatus`
> gains `pages`) — approved 2026-12-10, implemented; see *Changes in
> revision 20*.
> Revision 19 (a click on the
> map names the tile under it and the scans it was built from, in the
> panel: the mount's `probe(lng, lat)`, infra's new `scans` property) —
> approved 2026-12-01, implemented; see *Changes in revision 19*.
> Revision 18 (only the nearest
> loaded captures are drawn, half Spark's page pool's worth, so the rest give
> their root pages back to detail) — approved 2026-11-30, implemented; see
> *Changes in revision 18*.
> Revision 17 (two of Spark's
> quality settings in the panel: `sortRadial`, checkbox "Radial sort", and
> `coneFoveate`, slider "Edge detail") — approved 2026-11-17, implemented;
> see *Changes in revision 17*.
> Revision 16 (the page pool holds float32 centres, `pagedExtSplats`, and is
> 128 pages on desktop) — approved 2026-11-17, implemented; see *Changes in
> revision 16*.
> Revision 15 (captures in view
> load sooner after a move: the layer plans on `moveend`, the queue is
> ordered by the current view, up to `SPLAT_LOAD_CONCURRENCY` (3) load at
> once, and Spark gets `SPLAT_LOD_FETCHERS` (4) chunk fetchers) — approved
> 2026-11-06, implemented; see *Changes in revision 15*.
> Revision 14 (Spark moves from
> 2.3.1 to 2.4.0, pinned exactly; the layer's behaviour does not change) —
> approved 2026-10-30, implemented; see *Changes in revision 14*.
> Revision 13 (a "Snap tiles to
> ground" checkbox, `snapToGround`: checked, each tile on its own ground as
> in revision 12; unchecked, every tile lowered by one shared height,
> `SplatSource.sharedGroundZ`) — approved 2026-10-30, implemented;
> see *Changes in revision 13*.
> Revision 12 (a capture is a
> 100 m tile of infra's mosaic, placed by its georeference only; the
> control-point fit is removed; `SPLAT_MAX_CAPTURES` is 256; each tile is
> drawn with its own ground on the map's ground, the published `ground_z`
> replacing `altitude_m`, and the datum groups are removed) — approved
> 2026-10-29, its heights revised and approved 2026-10-30; see
> *Changes in revision 12*.
> Revision 11 (a header-placed capture's height is its `offsetz` less its
> group's datum, the median `offsetz` of the captures grouped with it) —
> approved 2026-10-29.
> Revision 10 (a capture is placed from its PLY header's georeference by
> default, height included; the control-point fit stays, behind
> `splats_placement`) — approved 2026-10-29.
> Revision 9 (`control_points.csv` gains `ALT`, the altitude of the capture
> file's origin) — approved 2026-10-25.
> Revision 8 (a capture's origin is read from exact `lng`/`lat` properties,
> not the tile's quantized point) — approved 2026-10-25.
> Revision 7 (the loader takes `.spz` only) — approved 2026-10-23.
> Revision 6 (fit on WGS 84, draw with per-axis metres) — approved 2026-10-23.
> Revision 5 (paged LoD: a tree built offline, streamed into a fixed page
> pool, and captures unloaded by distance and count) — approved 2026-10-23.
> Revision 4 (one frame for the file and its control points, which a scan
> takes from its PLY's georeference, not its poses) — approved 2026-10-22.

Source of truth for drawing 3D Gaussian splat captures (3DGS) on the map, and
for the infra that serves them. Behaviour changes here require this file to
change first.

Modules: `src/layers/splat/` — `index.ts` (`SplatSettings`, the entry),
`schema.ts` (`SplatSource`, `splatOf`, `lodUrlOf`, `splatTiles`, `splatsIn`,
`mercatorDistance`), `frame.ts` (`Anchor`, a `LocalFrame`; `rebased`,
`placeCapture`, `similarity`, `axesOf`), `residency.ts`
(`Residency`), `state.ts` (`SplatStatus`),
`records.ts` (`splatRecord`), `mount.ts` (`mountSplat`), `splatLayer.ts`
(`ThreeSplatLayer`), `stretch.ts` (`makeStretch`), `constants.ts` (ids and
constants), and `*.test.ts` beside them. Shared additions: `decomposeCamera`
in `src/lib/three`, `trueMetreAxes` in `src/lib/tiles/grid.ts`, and a second
proxy entry in `src/lib/tiles/proxy.ts` (since removed: the app fetches
`files` directly, `src/lib/tiles/specs/origins.md`). Infra: a `splats` table, its loader, a Martin
source, a static file service, the mosaic (`infra/specs/splat-mosaic.md`), and
`build-lod.sh` (`infra/specs/build-lod.md`).

## Purpose

Show the georeferenced Gaussian splat captures that infra holds, in place,
among the OSM buildings and the tree meshes. A splat is a view only. No other
layer reads it (sunlight, AO and temperature do not use it as an occluder), it
is not probed, and it is not exported.

## Renderer: Spark, inside a `ThreeLayer`

GeoLibre 3.0.0 lists `"gaussian-splat"` in `LAYER_TYPES` but draws nothing
for it in `@geolibre/map`. GeoLibre's own route, the `maplibre-gl-splat`
plugin, was rejected (`ai/DECISIONS.md`, entry added with this layer): it
brings a second three.js renderer and repaints every frame.

`ThreeSplatLayer extends ThreeLayer` and draws with **Spark**
(`@sparkjsdev/spark`, MIT, pinned exactly at `2.4.0`; peer `three >= 0.180.0`,
which the app's `three@^0.186.0` meets). It follows every rule of
`src/lib/three/specs/spec.md`, and portability rule 7 is unchanged:

- It uses the base's renderer. `SparkRenderer` is constructed with
  `{ renderer }` in `contextChanged`, and rebuilt when the context changes.
- All drawing happens inside `this.pass(...)` in `render`. The layer declares
  **no `prerender`**. Spark's own GPU work (sorting, accumulation, readback
  set-up) runs from `SparkRenderer.onBeforeRender`, which three calls inside
  `renderer.render`, which is inside `pass`.
- It reads `mainMatrix` only through `projection(args, model)`.
- Colour is premultiplied (`premultipliedAlpha: true`, Spark's default), which
  is what MapLibre's `ONE, ONE_MINUS_SRC_ALPHA` blend expects.
- Splats test depth and do not write it (Spark's defaults, `depthTest: true`,
  `depthWrite: false`).
- `blurAmount: 0.3`, Spark's setting for captures trained with anti-aliasing.
  All three current captures are (SPZ header flag `antialiased = 1`).
- **The host's canvas has no MSAA** (`antialias: false`). It is one context
  attribute for the whole map, and 4× multisampling costs Spark more than half
  its frame rate: rotating KY0917A in the app ran at 10 fps with it and 34 fps
  without (KY0917B in isolation: 16 → 38). The price is slightly stair-stepped
  building and tree-mesh edges at DPR 1; at DPR 2 they are not visible.

The layer draws each capture's **paged LoD tree**, a `.rad` that infra builds
from the tile's `.ply` (`infra/scripts/build-lod.sh`). Infra still validates
the tile's own file, which must be a `.ply`: it is the only format
`build-lod.sh` reads, so a row naming any other could never pass the LoD check.
The layer never fetches the file.

### Level of detail

Spark draws the captures through its **paged LoD**:

- Each `SplatMesh` is made with `{ url: lodUrlOf(source, splat), paged: true }`.
  The tree is built offline with `build-lod --quality --rad-chunked`
  (`bhatt-lod`), so nothing is built in the browser. It is **chunked**: the
  `.rad` is a small header, and each 64 K-splat chunk is its own file,
  `<stem>-lod-<n>.radc`, beside it, named in the header. `mesh.initialized`
  does not wait even for the header (corrected in revision 20: Spark 2.4.0's
  `SplatMesh.asyncInitialize` has no paged branch, so it resolves at once;
  `PagedSplats` fetches the header in the background, and the pager fetches
  the root, chunk 0, at the next LoD update). Spark fetches each chunk file whole, as the view
  needs it, directly from `files`. Each chunk carries its own ETag, so
  it can be revalidated on its own. Whether Spark's refetches hit the
  browser's cache was not measured.
- `SparkRenderer` is made with `enableLod: true`. Each frame it draws a
  budget of splats chosen from the trees of every loaded capture for the
  current view (Spark's platform default, 2.5 M on desktop and 1–1.5 M on
  mobile, times `lodSplatScale`, which since revision 22 starts at the
  platform scale, 2 on desktop and 1 on mobile: 5 M on desktop).
- **`SparkRenderer` is made with `pagedExtSplats: true`.** The page pool
  holds splats as `ExtSplats` (32 B, float32 centres) instead of
  `PackedSplats` (16 B, float16 centres). float16 rounds a centre to 3 cm
  between 32 and 64 m from the file's origin and 6 cm between 64 and 128 m,
  and a tile reaches ±50 m across and its ellipsoidal height in z; up close
  that showed as striping. It is a construction-time setting of the renderer,
  so it covers every capture. (`extSplats` on a paged `SplatMesh` is ignored
  by Spark, with a warning.)
- **The page pool is 512 pages on desktop** (`maxPagedSplats`
  `SPLAT_DESKTOP_POOL_PAGES` × `SPARK_PAGE_SPLATS`, 65,536, passed only when Spark's `isMobile()`
  is false), twice Spark's default, so at 32 B per splat it holds 1 GB on
  the GPU and 1 GB as a CPU copy (revision 22; 128 pages and 256 MB each
  from revision 16). On mobile
  `maxPagedSplats` is not passed and the pool is Spark's default, 128 pages
  on other mobile and 96 on iOS: a mobile GPU cannot afford desktop's 1 GB,
  and halving it, as revision 16 first weighed, would leave iOS fewer pages
  than the mosaic's 64 root pages (*Which captures load*). There the pool's
  memory doubles from 16 B splats, to 256 MB and 192 MB. The pool is allocated once and never grows.
  Pages are reused least recently used first, lazily: a page out of view
  stays resident until its slot is needed.
- **`numLodFetchers` is `SPLAT_LOD_FETCHERS` (4)**, passed to every
  `SparkRenderer` the layer makes (Spark's default is 3). It is how many
  chunk files Spark fetches at once, across every capture. Spark reads it
  only when it makes its pager, the first time a paged mesh is drawn, so it
  is a constant and not a setting. Why 4 and not more: it was set while
  `/files` and `/tiles` shared one proxied origin over HTTP/1.1, which
  browsers cap at 6 connections, leaving 2 for the other layers' tiles and
  capture headers. Since 2026-11-07 `files` is its own origin (and may be
  HTTP/2 at `VITE_FILES_URL`), so a higher value may now help; raising it is
  a separate, measured change (`src/lib/tiles/specs/origins.md`, rule 10). Chunks already
  in flight for an earlier view still finish before newer ones start
  (Spark has no cancellation), so more fetchers also shorten that wait.
- **`lodCleanupTimeoutMs` is Spark's default, 3 s** (not passed). A capture
  unrendered that long, whether hidden, not among the drawn (*Drawn*),
  below `minZoom` or unloaded, has its
  worker-side tree dropped and its pages returned to the pool. Rendering it
  again fetches them again, which is cheap: nothing is rebuilt.
- **The budget is not capped at the pool.** At the default budget the pool is
  already full, because a chunk is only partly used by any one view. A budget
  beyond what the pool can serve only makes the view coarser
  (`SplatPager.driveFetchers` fetches no more pages than the pool has).
- LoD updates and page loads finish through `onDirty`, like sorts, so the map
  still goes idle (invariant 3).
- **Spark's LoD stops at the pixel** (revision 23). Spark computes a
  `pixelScaleLimit` only when the camera is a `THREE.PerspectiveCamera`
  (checked in 2.4.0, `SparkRenderer.driveLod`):
  `2 / (projectionMatrix[1][1] × renderSize.y) × lodRenderScale`, the height
  of one drawing-buffer pixel at unit distance. The traversal does not refine
  a node whose splats are already smaller than that. The layer's camera is
  one (*The camera object*), so far tiles stop at pixel-sized splats and the
  budget and pages they no longer take go to nearer detail. `lodRenderScale`
  stays Spark's default, 1, and is not a setting. Before revision 23 the
  camera was a plain `THREE.Camera`: the limit was 0, the traversal was bounded
  by the budget alone, and sub-pixel splats took part of it.
- MapLibre's field of view is fixed, so `projectionMatrix[1][1]` changes only
  with the view's padding, not while panning or zooming. Spark redoes its LoD
  when the limit changes by more than 1e-5 relative, which a resize of the
  canvas does; a still camera does not.

Measured with both KZ0918 captures (31.6 M splats; Apple M4, headless Chromium
on Metal, 2026-10-23), in a harness with Spark alone (no map), against the
load-time tree this revision replaces (`lod: true`,
`lodCleanupTimeoutMs: Infinity`):

| | first draw | fps orbiting | browser memory (2-min soak) | JS heap |
| --- | --- | --- | --- | --- |
| load-time tree | 25–35 s per capture | 37.6 | 6.8–6.9 GB | 1.5 GB |
| **paged, 128 pages** | ~0 s | 39 | 2.0–2.1 GB, flat | 220–290 MB |
| **paged, 256 pages** (chosen in rev 5; rev 15 uses 128 pages at 32 B, the same memory) | ~0 s | — | 2.4 GB, flat | 320–390 MB |

In the app itself, with the map and every other layer, the tab holds
4.9–5.1 GB, flat, with the splats on and 1.85 GB with them off. Measured
again with the chunked files, the same 2-minute run read both headers by range
(`206`) and fetched 464 chunk files (`200`), and no `.spz`. Panning 12 km away
unloaded both captures, and panning back loaded them again.

While the camera keeps moving, pages are refetched continuously: about 19
chunks a second with 128 pages and 11 with 256 (at about 1.1 MB each). In a
still view the pool settles within 5 s. The paged `.rad` lands within 0.26 px
(about 0.15 m) of the `.spz` drawn without LoD, so a capture's placement holds
for its tree.

History: the load-time tree (`lod: true`) was chosen on 2026-10-21 over no
LoD (7 fps on KY0917B) and over `"quality"` (76 s per load). It built the tree
from the whole file on every load (17.8 s for 6.45 M splats) and held every
splat.

**Spark is imported dynamically** the first time a capture is due to load. It
is ~2.6 MB minified, and a session that never zooms in on a capture never
downloads it. It is imported once, however many loads ask for it at once. A
failed import is not kept, so a later load tries again.

## The camera — `decomposeCamera` (in `src/lib/three`)

Every other three.js layer sets `camera.projectionMatrix = projection(args,
model)` and leaves the view as identity. That works for meshes, but not for
Spark. Its vertex shader moves each splat centre into **view space** with the
view matrix and culls `z >= 0`. It takes the focal length in pixels from
`projectionMatrix[0][0]` and `[1][1]`, and it builds each splat's footprint
from the Jacobian of a **standard perspective**. A combined matrix breaks all
three. So the layer splits it again:

```ts
decomposeCamera(clipFromLocal: THREE.Matrix4): {
  projection: THREE.Matrix4;   // P: perspective, w row exactly (0, 0, −1, 0)
  view: THREE.Matrix4;         // V: rigid (rotation + translation), det +1
} // P · V == clipFromLocal × s, for one s > 0
```

- **Method.** Scale the input by `s = 1 / |w row's 3×3 part|`. The view's `z`
  row is minus the scaled `w` row, so the camera looks down −z and `w` keeps its
  sign. Gram–Schmidt on the `y` row, then the `x` row, against it gives the
  view's `y` and `x` rows and `P`'s focal lengths, skew and principal point.
  The view's translation follows by back-substitution, and `P`'s depth row
  `(0, 0, A, B)` is solved from the scaled `z` row.
- **Exact depth.** `P · V` reproduces the input's `z` row, so a splat tests
  the same depth MapLibre would. Buildings in front hide it.
- **It throws** when the input is not a perspective camera of this form:
  `det V < 0` (a reflection), a depth row with a component off the view's `z`
  axis (relative residual > 1e-9), or a non-finite input. A throw is a bug in
  the frame, not a state to recover from.
- **Pure, in `src/lib/three`.** It reads no map and imports no layer (rule 9).

**Spike result (2026-10-20).** Matrices were captured from MapLibre 6.10.0 (the
app's version) at pitch 0°, 30°, 60° and 85°, bearings 0°, −28°, 135° and 200°,
and with 360 px left and 120 px top padding. Each was multiplied by the
app's own `mercatorFrame(centre, metre)`. Every one decomposed with:
round-trip error ≤ 3e-18 relative, depth residual ≤ 5e-16, `det V = +1`, skew
≤ 1e-16. Padding only moves the principal point (`P[0][2] = −0.28`); Spark's
Jacobian does not read it, which is correct for an off-centre frustum.
KY0917A (2.8 M splats) rendered upright and undistorted at every view, hidden
by a test extrusion in front and drawn over it from behind, on an Apple M4. The
captured matrices become the test fixtures below.

### The camera object (revision 23)

The layer hands Spark and three's renderer one **`THREE.PerspectiveCamera`**,
made once, never a plain `THREE.Camera`. Spark reads the class: only a
`PerspectiveCamera` (or `OrthographicCamera`) gets a pixel limit
(*Level of detail*). Its fields are not used:

- `matrixAutoUpdate` and `matrixWorldAutoUpdate` are `false`, as before.
- Each `render` copies `decomposeCamera`'s `P` into `projectionMatrix` and
  its inverse into `projectionMatrixInverse`, `V` into `matrixWorldInverse`,
  and `V⁻¹` into `matrixWorld`.
- **`updateProjectionMatrix()` is never called.** It would rebuild `P` from
  `fov`, `aspect`, `near` and `far`, which MapLibre does not set, and the
  splats would leave the map. `fov`, `aspect`, `near`, `far` and `zoom` keep
  three's defaults. three's renderer reads the matrices, and Spark reads
  `projectionMatrix` and `matrixWorld`. Spark also copies `near` and `far`
  into its splat uniforms each frame, but only its portal shader uses them,
  and the layer draws no portals (checked in 2.4.0).
- `projectionMatrixInverse` is kept in step because three's `unproject`, and
  so `Raycaster.setFromCamera`, reads it; nothing in the layer does today.

### The frame

The model matrix is `mercatorFrame(centre, metre)` — the shared helper,
unchanged, with no extra rotation (the spike shows `det V = +1` with it as is).
It is built at an **anchor** (`Anchor` in `frame.ts`), not at the map centre.
The anchor is set when the layer first plans its tiles, as the frame at the
view centre (`frameAt` in `lib/tiles`). It moves
to the view centre only on `viewSettled`, and only if the centre is more than
`SPLAT_REBASE_M` (20 km) from it (`rebased`). Each capture's mesh sits in this frame at its own offset from the
anchor, computed in double precision on the CPU from its position and ground,
once when it loads and again when the anchor moves. While navigating, the
camera is the only thing that changes.

**Why not recentre every frame.** Spark caches each mesh's world transform when
it updates, and that runs one tick after the draw (it is skipped while a sort
is running). The draw itself uses the live camera. Moving the origin every frame
changes every mesh's world transform, so mid-drag the captures were drawn at a
stale origin with the current camera. They slid against the buildings and
snapped back when the map came to rest.

**Precision.** Within 20 km of the anchor, float32 loses about 1 mm, and Spark's
cache is stored relative to the camera anyway. When the anchor moves, at most
one frame may draw the old cache; Spark's `onDirty` repaints straight away.

`metre` is taken at the anchor's latitude and moves only with it: a centre
latitude's metre would change every mesh's transform on a north–south drag.
Each capture is scaled by its own latitude's metre over the anchor's, so its
size in metres is exact wherever it sits relative to the anchor.

**True metres, per axis.** A capture is metric, in true (WGS 84) metres, and
infra places it on the ellipsoid (*Georeference CSV → `splats` table*). The
map is spherical Web Mercator: it draws a latitude/longitude as if on a sphere
of R = 6,371,008.8 m, so a true metre is drawn as `R / N(φ)` map metres east
and `R / M(φ)` north, N and M the prime-vertical and meridian radii of WGS 84
(`trueMetreAxes(lat)` in `lib/tiles/grid.ts`). At Taipei (25.04° N) that is
0.99828 east and 1.00381 north. No uniform scale matches both, so:

```
placement(splat) = diag(east, north, 1) · rotateZ(−heading) · scale(scale)
```

with `east, north = axesOf(splat) = trueMetreAxes(splat.lngLat[1])`, one value
per capture (they vary by under 10⁻⁷ across 300 m). Up is not stretched:
heights stay in metres as the map draws them. The mesh's whole transform is
`translation · k · placement`, with `k` the uniform latitude ratio above.

**Spark keeps one scale of a mesh's matrix.** Its default path reduces
`mesh.matrix` to translation, rotation and the mean of the three scales
(`SplatTransformer.updateFromMatrix`), so the per-axis part cannot ride in it.
`placeCapture(splat, anchor, groundZ?)` in `frame.ts` is the one place this transform is
computed. It returns `{ matrix, origin, axes }`, the whole transform split in
two, and the layer only copies them onto the mesh and its stretch:

- `mesh.matrix = translation · k · similarity(splat)`, where `similarity` is
  `rotateZ(−heading) · scale(scale)`, a rotation and one scale, which Spark
  carries exactly.
- The mesh's **world modifier** (`makeStretch` in `stretch.ts`, a dyno block)
  moves each splat's centre to `o + diag(east, north, 1)·(c − o)` in the
  layer's frame, with `o` the mesh's translation. Because `k` is uniform, this
  equals `translation · k · placement`. The layer sets `o` from `origin`
  whenever it places the mesh (on load and on a rebase) and calls
  `mesh.updateVersion()` so Spark regenerates with it.
- The Gaussians' shapes are not stretched. A 0.4% stretch of a splat is not
  visible.

Spark's `covSplats` mode would carry the full matrix, but it cannot be used
with paged meshes. In 2.4.0, as in 2.3.1, a `paged: true` mesh never sets
`extSplats`, so
`SplatMesh({ covSplats: true, paged: true })` throws `CovSplats requires
ExtSplats`.

## Repainting

`SparkRenderer`'s `onDirty` (a sort or a load finished) calls `this.repaint()`.
Nothing else requests a repaint. The spike confirms the map goes quiet: with a
capture loaded and the camera still, no frame was drawn over 4 s. So `idle`
still arrives, and sunlight and AO keep recomputing on `viewSettled`.

## Data — served by infra

### The captures

What the layer draws are the **tiles of infra's mosaic**
(`infra/specs/splat-mosaic.md`): 100 m × 100 m squares of a grid fixed in the
UTM zone, each holding, for every 1 m voxel in it, the splats of the one scan
judged best there (`infra/specs/voxel-quality.md`). Each tile is
`infra/data/3dgs/tiles/<tile>.ply`, and what the layer draws is its LoD tree,
`infra/data/3dgs/lod/<tile>-lod.rad` and its chunks `<tile>-lod-<n>.radc`,
built by `infra/scripts/build-lod.sh` (*Level of detail*). A tile's id is
`<EPSG>-<E0>-<N0>`, its south-west corner in whole metres, e.g.
`32651-352600-2770000`. To the layer a tile is a capture like any other.

The scans as delivered sit in `infra/data/3dgs/original/<scan>/` and are never
modified (`infra/CLAUDE.md`). Three steps derive the tiles from them, each an
explicit command:

1. `infra/scripts/process-splat.sh <scan>` aligns a scan against its RTK and
   lidar and removes its outlying, oversized and floating Gaussians, writing
   `clean/<scan>.ply` (`infra/specs/process-splat.md`).
2. `node infra/scripts/splat-mosaic.mjs` moves every cleaned scan into one
   frame, keeps one scan's splats per voxel, and writes the tiles and
   `georef.csv`.
3. `infra/scripts/build-lod.sh --all` builds each tile's tree.

Only the align step moves Gaussians, by one rigid correction within the scan's
own frame. The cuts and the choice between scans only remove them.

**The scans.** The 22 delivered scans are **georeferenced PLY**, metric, z up,
SH degree 0, anti-aliased. The header names a UTM zone (`comment epsg 32651`)
and an offset (`comment offsetx/y/z`), and a point at UTM (E, N, h) is stored
at (E − offsetx, N − offsety, h − offsetz): x east, y north of the grid,
origin the scan's first GNSS fix. All 22 are in UTM 51N, so the mosaic moves
each into the zone by its offset alone, with no rotation and no scale. Their
poses are in another frame, which only the align step reads. (The positions
as stored are what splat-transform's `.ply` output keeps; its `--stats`, its
library and its `-V` filters see x and y negated.)

Before the mosaic each scan was its own capture, served as SPZ v3. The KY0917
captures this layer was first built against were SPZ v2, metric, z up with
the ground at z ≈ 0:

| file | splats | bytes | extent x · y · z (m, 1st–99th percentile) |
| --- | --- | --- | --- |
| `KY0917A.spz` | 2,835,204 | 40 MB | 101 · 108 · 13 |
| `KY0917B.spz` | 6,454,811 | 93 MB | 111 · 102 · 13 |
| `KY0917C.spz` | 6,559,715 | 94 MB | 170 · 97 · 15 |

**The frame.** Every tile is drawn in **its file's frame**, as stored: z-up,
metric, its centre the origin, +y grid north, z the WGS 84 ellipsoidal
height (`offsetz` 0). That is the delivered scans' convention, with the tile's centre as the
offset, so a tile is placed by exactly the rule a scan was placed by
(*Georeference CSV → `splats` table*). A file stored any other way is a
delivery to fix, not something infra or the layer corrects.

### Georeference CSV → `splats` table

Each tile carries its own georeference, a UTM zone and an offset, in its
header (*The captures*), and the loader places it from that alone. The
database reads no PLY, so the mosaic writes the same values into a CSV beside
the tiles, one row per tile, and the loader reads that.

**File:** `infra/data/3dgs/georef.csv`, one row per capture, written whole
by `splat-mosaic.mjs`. The header is matched exactly:

```
SplatID,File,EPSG,OFFSETX,OFFSETY,OFFSETZ,GROUNDZ,SCANS
32651-352600-2770000,32651-352600-2770000.ply,32651,352650,2770050,0,24.98731,KY0917A;KY0917C
```

| column | meaning | rule |
| --- | --- | --- |
| `SplatID` | the capture's stable id | non-empty; unique |
| `File` | file name inside `data/3dgs/tiles/` | no `/`; ends in `.ply` (lower case); the file exists; unique; its LoD exists |
| `EPSG` | the header's `epsg`: WGS 84 / UTM | an integer in 32601–32660 or 32701–32760 |
| `OFFSETX`, `OFFSETY` | the header's `offsetx`, `offsety`: the UTM easting and northing of the file's origin, the tile's centre | finite |
| `OFFSETZ` | the header's `offsetz`: the height of the file's origin, in `gnss.csv`'s datum (WGS 84 ellipsoidal); 0 for a tile, whose z is that height itself | finite |
| `GROUNDZ` | the capture's ground, in the same datum: the height drawn at the map's ground. For a tile, the mosaic's estimate (`infra/specs/splat-mosaic.md`, *The ground*) | finite |
| `SCANS` | the scans the capture was built from, `;`-separated (revision 19). For a tile, every scan that won a voxel in it, most voxels first, ties by name (`mosaic.json`'s `won_by`) | may be empty (unknown); each name non-empty after trimming, no name twice |

**The placement** (in `sql/04_splats.sql`, PostGIS, per capture),
with `O` the origin `(OFFSETX, OFFSETY)` in `EPSG` and `P` the point 100 m
grid-north of it, `(OFFSETX, OFFSETY + 100)`:

- `geom` = `O` transformed to WGS 84 (`ST_Transform`, PROJ's UTM). Local
  `(0, 0)` lands there.
- `heading_deg` = the geodesic azimuth from `O` to `P` on the WGS 84
  ellipsoid (`ST_Azimuth` on `geography`), in [0, 360). The file's +y is grid
  north, so this is 360° plus the grid convergence (359.38° for KZ0918). Over
  100 m the azimuth is exact to under 10⁻⁵°.
- `scale` = the geodesic distance from `O` to `P` (`ST_Distance` on
  `geography`), over 100: one file unit in true metres, 1/k, k UTM's point
  scale (1.00013 for KZ0918).
- `ground_z` = `GROUNDZ − OFFSETZ`: the ground's height in the file's own
  frame, as a local z (*The ground*, below). The app draws local
  z = `ground_z` at the map's ground, so the origin lands `ground_z × scale`
  metres below it (`scale` reaches z too).

**The ground.** The map has no terrain, so an ellipsoidal height cannot be
drawn as it is: it puts every capture some 25 m in the air. Instead each
capture is lowered by its own ground, `GROUNDZ`, so that ground lands on the
map's, where the trees and buildings stand. A tile's z is the ellipsoidal
height and its `OFFSETZ` 0, so its `ground_z` is `GROUNDZ` itself, the
ground's ellipsoidal height, about 25 m for the delivered scans.

Each capture is grounded on its own. Inside a capture the heights stay
exactly RTK's; between two touching tiles whose grounds differ, the
difference is removed, so a surface crossing their edge shows a step there
(the mosaic spec, *The ground*, gives its size and reports the largest).
The loader does not group, smooth or check the grounds: they are the
mosaic's, or the hand-written CSV's.

The load prints each capture's `OFFSETZ`, `GROUNDZ` and `ground_z`.

**The shared ground (app only).** The steps at tile edges can be traded for
small offsets from the map's ground: with `snapToGround` off (*Settings*),
the app lowers every capture by one height, `SplatSource.sharedGroundZ`,
instead of its own `ground_z`. Inside the mosaic the heights are then RTK's
throughout, with no step at any edge, and each tile sits
`(ground_z − sharedGroundZ) × scale` metres below the map's ground (above it
when negative). `sharedGroundZ` is a local z, like `ground_z`; for a tile,
whose `OFFSETZ` is 0, it is an ellipsoidal height. The app's value is the
median of the delivered tiles' `GROUNDZ`, 25.85 m (they span 25.07–26.26 m),
so no tile is off by more than about 0.8 m. Infra publishes nothing new for
it: it is a fact about the dataset, a descriptor field (rule 8).

**Row rules.** Every problem is collected and the whole splat load fails,
naming the CSV line or the capture: an empty `SplatID` or `File`; a `File`
that is a path, not `.ply`, or not in `data/3dgs/tiles/`; an `EPSG` that is
not an integer in the UTM ranges; an `OFFSET*` or a `GROUNDZ` that is not a
number; a `SCANS` with an empty name (`A;;B`, a trailing `;`) or a name
twice; a `SplatID` or a `File` on two rows; a capture without its LoD. A
missing `georef.csv` loads an empty table and says so.

### The `splats` table and its loader

`sql/01_schema.sql` holds the table (idempotent, dropped and recreated):

```sql
CREATE TABLE splats (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, -- MVT feature id
  splat_id    text NOT NULL UNIQUE,         -- the tile's id
  file        text NOT NULL UNIQUE CHECK (file !~ '/'), -- <tile>.ply, in data/3dgs/tiles/
  bytes       bigint NOT NULL CHECK (bytes > 0),        -- from pg_stat_file at load
  ground_z    double precision NOT NULL,    -- the local z drawn at the map's ground
  heading_deg real NOT NULL CHECK (heading_deg >= 0 AND heading_deg < 360), -- of local +y, clockwise from north
  scale       real NOT NULL CHECK (scale > 0), -- local units → metres
  geom        geometry(Point, 4326) NOT NULL, -- where local (0, 0) lands
  lng         double precision GENERATED ALWAYS AS (ST_X(geom)) STORED, -- geom's, exactly
  lat         double precision GENERATED ALWAYS AS (ST_Y(geom)) STORED, -- (*Martin*, below)
  scans       text NOT NULL                 -- SCANS, trimmed: ';'-separated names, '' when unknown
);
```

`lng` and `lat` are generated from `geom`, so the loader writes only `geom` and
the two can never disagree.

`sql/04_splats.sql` loads it, with its inputs as psql variables like the tree
loader: `splats_georef` (default `/data/3dgs/georef.csv`), `splats_dir`
(default `/data/3dgs/tiles`) and `splats_lod_dir` (default `/data/3dgs/lod`).

- One transaction: truncate, `COPY` into a text staging table, validate,
  place, insert.
- **Optional.** A missing CSV loads an empty table and says so; it is not an
  error (the custom-trees rule).
- **A bad row fails the whole splat load**, naming the CSV line or the
  capture and the rule. The tree load, which ran before, is unaffected.
- `load.sh` runs it after `03_checks.sql`. `test/run.sh` loads a
  `georef.csv` holding KZ0918-075047's header and a southern-hemisphere one,
  and checks the placement against values computed outside PostGIS: the
  origin within 1 mm, `heading_deg` 359.38231° within 0.001°, `scale`
  1.0001324 within 1e-5, `lng` and `lat` equal to `ST_X(geom)` and
  `ST_Y(geom)` exactly, the file's size, and that a re-run gives the same
  ids. It rejects a wrong header (the revision 12 header, without
  `GROUNDZ`, among them), an empty `SplatID`, a non-numeric offset or
  `GROUNDZ`,
  an `EPSG` outside UTM, a missing file, a directory, a `File` that is not
  `.ply` (a `.spz`, a `.txt`, an upper-case `.PLY`), an empty `File`, a
  `File` that is a path, a duplicate `SplatID`, a `File` on two rows (with
  the row's shape as the hint), and a capture without its LoD. A missing
  `georef.csv` loads nothing.
- The ground: captures at (`OFFSETZ`, `GROUNDZ`) (26.9, 25.3), (0, 24.98731)
  and (10, 10) load at `ground_z` −1.6, 24.98731 (exactly: double
  precision) and 0, each on its own: no capture's ground moves another's.
  The load's report gives each capture's `OFFSETZ`, `GROUNDZ` and `ground_z`
  with those values.
- The mosaic's own output: a `georef.csv` written by the real
  `splat-mosaic.mjs` from two scans loads both tiles, each at its centre
  within 1 mm (against `scripts/utm.mjs`'s inverse), facing grid north, and
  each at `ground_z` = its `GROUNDZ`.

### Martin: the `splats` source

`martin.yaml` publishes the table, explicitly, as source id **`splats`** and
MVT layer **`splats`**: `id_column: id`, point geometry, `minzoom: 14`,
`maxzoom: 20`, properties `splat_id`, `file`, `bytes`, `ground_z`
(`float8`), `heading_deg`, `scale`, `lng` and `lat` (both `float8`), and
`scans` (`text`, revision 19). These names join the
published interface in `infra/CLAUDE.md`, next to `trees`.

**The point geometry is not the origin.** MVT stores geometry as integers on
the tile's `extent` grid. The layer reads the z14 tiles, and with
`extent: 4096` a z14 tile in Taipei is about 2.2 km wide, so the grid step is
about 0.54 m. A point snaps up to 0.27 m on each axis. Measured on the 22
captures, the snap moved each origin by 0.12–0.37 m, in a different direction
for each capture, so overlapping captures were drawn up to about 0.5–0.7 m
apart. `ST_AsMVT` writes `float8` properties as MVT doubles, so `lng` and
`lat` arrive exact. The geometry still decides which tiles hold a capture,
and nothing more.

### The files: a static `files` service

Martin serves tiles only. A new Compose service, `files` (`nginx`, pinned
image), serves `./data/3dgs/tiles` read-only at `/3dgs/`, and
`./data/3dgs/lod` at `/3dgs-lod/`, on `127.0.0.1:${FILES_PORT:-3080}`. Its paths are in `infra/files-locations.conf`:
`sendfile`, byte ranges, `Cache-Control: no-cache` with ETags (a replaced file
is refetched, an unchanged one is not), no directory listing, and no gzip.
The layer fetches only from `/3dgs-lod/`.
It also sends CORS headers for any origin, and `PUBLISH_ADDR` can publish it
beyond `127.0.0.1`, for frontends other than this app that read it directly
(`infra/specs/network-access.md`). With an operator-supplied certificate it also
serves them over HTTPS with HTTP/2 on `FILES_TLS_PORT` (default 3443), for those
same direct readers (`infra/specs/files-http2.md`). Since 2026-11-07 the app is one of those direct readers too.

The browser fetches it directly, cross-origin, at the build-time origin
`VITE_FILES_URL`, default `http://localhost:3080`, with the same validation
rules and failure messages as `VITE_TILES_URL` (`src/lib/tiles/specs/origins.md`;
until 2026-11-07 this was a same-origin `/files` proxy). `files` answers the
`Range` request and its preflight with CORS headers and the `206`: Spark reads
a `.rad` header by range. The browser asks for
`http://localhost:3080/3dgs-lod/32651-352600-2770000-lod.rad`, then its chunks,
`…/3dgs-lod/32651-352600-2770000-lod-<n>.radc`.

## `SplatSource` — the descriptor

Rule 4: the layer holds no endpoint. `src/sources.ts` gains `SPLATS`, and
`src/lib/tiles/specs/spec.md`'s *Source descriptors* gains its type:

```ts
// layers/splat — georeferenced Gaussian splat captures
interface SplatSource {
  tiles: string;          // "<VITE_TILES_URL>/splats/{z}/{x}/{y}"
  sourceLayer: string;    // "splats"
  files: string;          // "<VITE_FILES_URL>/3dgs/" — a capture's file is files + its `file`
  lodFiles: string;       // "<VITE_FILES_URL>/3dgs-lod/" — what the layer draws; see lodUrlOf
  attribution: string;    // in the map's credit line while a capture is drawn
  name: string;
  sharedGroundZ: number;  // 25.85 — the local z drawn at the map's ground for
                          // every capture when snapToGround is off
  captureSizeM: number;   // 100 — a capture's square, in its own units, about
                          // its origin: what a click is tested against (revision 19)
}
```

`schema.ts` holds the one reading (rule 5):

- `splatOf(props)` reads one feature into a `Splat` (`id`, `file`,
  `lngLat`, `groundZ`, `headingDeg`, `scale`, `bytes`, `scans`). It returns
  `null`, never a guess, for a feature with a missing or invalid property.
  `scans` is the `scans` property split on `;`, each name trimmed: `[]` for
  `""`. A `scans` that is not a string, or holds an empty name or a name twice,
  is invalid (the loader's rule, held on both sides).
  `lngLat` is `[lng, lat]` from the `lng` and `lat` properties, which must be
  finite with `lng` in [−180, 180] and `lat` in [−85.06, 85.06] (Web
  Mercator's range). It never comes from the feature's geometry, which is
  quantized (*Martin: the `splats` source*). The geometry is not read at all,
  so its type is not checked either.
- `lodUrlOf(source, splat)` is the capture's paged LoD tree, the one URL the
  layer fetches: `lodFiles + <stem>-lod.rad`, where `<stem>` is `file` less
  its last extension, encoded. This is the one place in the app that holds
  the name rule. `infra/sql/04_splats.sql` requires the same file under the
  same rule, so the published interface carries no second file name.
- `placement(splat)` returns its matrix in the local metre frame:
  `diag(east, north, 1) · rotateZ(−heading) · scale(scale)`, that is
  `diag(east, north, 1) · similarity(splat)` with `east, north = axesOf(splat)`.
  The translation from the anchor is added by the layer (*The frame*).
- `splatTiles(source)` is the `TileSource<Splat>` adapter for `TileStore`,
  like `treeTiles`.
- `splatsIn(perTile, centre)` merges the captures of several tiles, once each
  by `id` (a point in a tile's buffer arrives once per covering tile), nearest
  the view's centre first.

## Which captures load

These rules, everything below except the fetching, are `Residency` in
`residency.ts`. It is plain data: the queue, the loaded set, the one loading
and the errors, with distances from the view's centre. It holds no mesh and
does no I/O. The layer offers it what the tiles hold, asks `next` what to load
(and what that evicts), reports each load with `done` or `failed`, and
disposes what `next` evicts and `settle` unloads. `SplatStatus`'s counts come
from it.

- The layer keeps its own `TileStore` with `splatTiles(SPLATS)`, on the shared
  z14 grid. **It plans on `viewMoved`** (the map's `moveend`, through
  `ThreeLayer`), on `viewSettled`, and also when it is attached, shown, or its
  `minZoom` changes (so a capture appears without waiting for the next pan).
  Only while the layer is visible and the map zoom is at least `minZoom`, it
  takes the view's centre as the view and asks the store for the z14 tiles
  covering the view. Planning on `moveend` starts the lookup as soon as the
  camera stops, not after `idle`, which also waits for every other source's
  tiles. Planning again on `viewSettled` costs nothing when the view has not
  changed (the store fetches no tile twice). Rebasing and unloading stay on
  `viewSettled` alone (*The frame*, *Distance*).
- A capture whose anchor is in those tiles is queued once, when it is first
  seen. The tiles are those meeting the view's ground footprint, clipped to
  `SPLAT_FETCH_HALF_M` (2 km) around the centre, plus one ring (`planTiles`
  in `lib/tiles`, shared with AO).
- **Order.** Each time `next` is asked, it chooses the queued capture
  **nearest the view at the latest plan** (`moveend`, `idle`, shown,
  attached, or `minZoom` changed), whenever it was found. A load that finishes
  mid-gesture ranks by that view, not the moving camera. Earlier, the
  queue kept the order captures were found in, so after a move the captures
  under the camera waited behind those queued for the earlier view. Ties keep
  the order they were found in.
- **Concurrency.** Up to **`SPLAT_LOAD_CONCURRENCY` (3)** captures load at
  once. A load is `SplatMesh` construction through `mesh.initialized`, which
  waits only for the `.rad` header (*Level of detail*). Each finished or
  failed load starts the next. Earlier, one loaded at a time, and the 64
  tiles of the mosaic took 64 header round trips in a row. 3, not more:
  header requests share the origin's 6 HTTP/1.1 connections with Spark's
  `SPLAT_LOD_FETCHERS` chunk fetchers. Loads finish in any order, and each is
  added to the scene when it finishes.
- **Distance.** On `viewSettled`, while the layer is drawing, a loaded
  capture whose anchor is more than **`SPLAT_KEEP_M` (10 km)** from the view's
  centre is unloaded, and a queued one that far is dropped from the queue.
  A capture still loading that far is forgotten as well. When its load
  finishes, its mesh is disposed, not added to the scene, and the next load
  starts. It holds its `SPLAT_LOAD_CONCURRENCY` slot until then, since its
  request is still in flight, but it is no longer in `loading` and does not
  count toward `SPLAT_MAX_CAPTURES`.
  10 km exceeds the farthest a capture can load from (the 2 km clip, a
  partial z14 tile and one ring: about 6.4 km per axis, 9.1 km on the
  diagonal; a test checks this at several latitudes). So a capture just
  loaded is never unloaded on the next settle, and one at the edge does not
  reload repeatedly.
- **Count.** At most **`SPLAT_MAX_CAPTURES` (256)** are loaded or loading at
  once. When one more is due, the farthest loaded capture is unloaded if it is
  farther than the one due; otherwise the one due waits in the queue until the
  next plan. A capture still loading is never evicted. A capture is a 100 m tile, and the delivered scans cover at most 64
  (their header extents span about 740 m × 700 m), so every tile loads; with
  the earlier 16, only the nearest 16 drew and the mosaic had holes. Each
  paged mesh needs at least its root page. Since revision 18 only the
  nearest `drawLimit` hold one (*Drawn*), so roots take at most 153 of the
  desktop pool's 512, which leaves at least 359 for detail (448 with the
  delivered mosaic's 64 tiles), and at most 28 of iOS's 96, which leaves
  iOS 68. That is to be measured (*Open items*).
- **Drawn.** Of the loaded captures, only the **`drawLimit` nearest the
  view** are drawn (`mesh.visible = true`). The rest stay loaded, with
  their mesh in the scene, but hidden (`mesh.visible = false`). Distances are
  as in *Order*: from the view at the latest plan to each capture's anchor.
  Ties keep the order the captures finished loading in.
  - **`drawLimit` is 0.3 of Spark's page pool**, read from the renderer:
    `floor(maxPagedSplats / SPARK_PAGE_SPLATS × SPLAT_ROOT_SHARE)`, with
    `SPLAT_ROOT_SHARE` 0.3 (0.5 from revision 18 to 21). That is 153 on
    desktop (512 pages), 38 on other mobile (128), and 28 on iOS (96). Before Spark's renderer exists nothing
    is drawn, so no limit is needed.
  - **Why.** Spark (checked in 2.4.0, `updateLodInstances` and
    `SplatPager.driveFetchers`) culls no mesh by frustum or distance: every
    drawn paged mesh takes part in the LoD. Each LoD update puts **every
    drawn mesh's root chunk first** in the fetch order, nearest first, before
    any detail chunk. Only pages outside the first `maxPages` of that order
    can be reused, so **a drawn mesh's root page is never freed**, however
    far it is. Measured 2026-11-30 against the remote stack (95 tiles, home
    view, desktop): 95 of the 128 pages were roots, detail got 33, and
    fetching stopped at exactly 128 chunks. Zooming in to z19 then fetched 6
    more. With a 256-page pool it stopped at exactly 256, with 161 for detail.
    The first 7 s went to the 95 roots (127 MB) before any detail chunk.
  - **Why a count and not a radius.** A tile is 100 m, so a radius `r` holds
    about π(`r`/100 m)² tiles: 300 m already about 28, 500 m about 78. A
    radius bounds nothing as the mosaic grows. A count keeps the roots to
    0.3 of the pool, whatever the density, and leaves the rest for
    detail.
  - **When.** Recomputed each time the layer plans (`moveend`, `viewSettled`,
    shown, attached, `minZoom` changed) and each time a load finishes. Not
    during a gesture: like loading, the drawn set changes when the camera
    stops. The layer requests a frame only when some mesh's visibility
    changed. A capture that finishes loading while the layer is not drawing
    (hidden, or below `minZoom`) joins the scene hidden, and the next plan
    decides whether it is drawn.
  - **Hiding.** Spark drops a hidden mesh's worker tree and returns its pages
    after `lodCleanupTimeoutMs` (3 s, Spark's default, unchanged). A capture
    shown again within 3 s still has its pages. Later, Spark refetches its
    root and the detail the view needs. No header is fetched and no mesh is
    rebuilt. Those 3 s are the hysteresis: a short move that ranks a capture
    out and back costs nothing.
  - **Cost.** In a view that shows more than `drawLimit` tiles, the farthest
    show no splats, only the map beneath. Accepted, because some bound is
    needed anyway: past 512 tiles the desktop pool could not hold even their
    roots (Spark then warns, `# paged SplatMeshes exceeds maxPages`).
  - Everything else in this section is unchanged. A hidden capture counts as
    loaded, toward `SPLAT_MAX_CAPTURES`, and is unloaded by distance and
    count as before.
  - Pure: `Residency.drawn(view, limit)` gives the ids of the `limit` loaded
    captures nearest `view`. The layer sets each mesh's `visible` from it.
  - **Measured after** (2026-11-30, the same run, remote stack, 95 tiles,
    desktop, `drawLimit` 64): the first fill fetched 64 roots and 64 detail
    chunks, against 95 and 33, and its first detail chunk came 2.3 s sooner
    (8.1 s after the layer was shown, against 10.4 s). The pans fetched 2, 11
    and 2 chunks, and the zoom to z19 fetched 11, against 6. The State line
    read `95/95 loaded · 64 drawn`. Screenshots of the home view before and
    after differ only at the far edge, where a few tiles no longer draw.
- **Unloading** removes the mesh from the scene, disposes it, and forgets the
  capture (`loaded` and `known`). If its tile is planned again, it is found
  again and reloaded, which costs a header fetch and the pages the view
  needs. Spark returns its pages to the pool at its next LoD update once it
  has gone unrendered for `lodCleanupTimeoutMs`; `dispose` alone does not.
- Below `minZoom`, or when hidden, nothing new loads and nothing is unloaded
  by the layer. Spark frees an unrendered capture's pages and tree itself
  after 3 s, and fetches them again when it shows.
- **Memory** is bounded by Spark's page pool and by `SPLAT_MAX_CAPTURES`.
  The pool is 1 GB on the GPU and 1 GB on the CPU on desktop (512 pages
  at 32 B per splat), 256 MB each on other mobile (128 pages) and 192 MB
  each on iOS (96 pages) (*Level of detail*). It does not depend on how
  many captures infra holds or on how long the map has been panned. In the
  app, with both KZ0918 captures in view, the tab held 4.9–5.1 GB, flat over
  a 2-minute orbit, against 1.85 GB with the splats off. In the Spark-only
  harness it held 2.4 GB (*Level of detail*).
- **When every capture is unloaded** the layer draws nothing, so Spark's
  cleanup does not run, and the last captures' worker trees and page
  assignments stay until a capture loads again. This holds no extra memory,
  because the pool is allocated either way, and it is bounded by
  `SPLAT_MAX_CAPTURES`.

## The mount — `mountSplat(ctx, { splats }, settings, hooks)`

Follows `src/lib/mount/specs/spec.md`, and adds one row to its table:

| factory | sources | `S` | hooks | extra members |
| --- | --- | --- | --- | --- |
| `mountSplat` | `{ splats: SplatSource }` | `SplatSettings` | `onStatus(SplatStatus)` | `probe(lng, lat)` (revision 19) |

A fifth argument, `deps`, replaces Spark, `fetch`, the footprint and the tile
adapter in tests. A host never passes it.

- Constructs `ThreeSplatLayer` and registers its paint bridge under
  `SPLAT_LAYER_ID`.
- `update` pushes only what changed. Visibility and opacity go through the
  bridge, never straight to the class.
- `prepareSync` re-adds the custom layer through `nativeLayer().ensureAdded()`
  if the style dropped it, then returns the one record.
- `dispose` clears the bridge and disposes the class: the `SplatMesh`es, the
  `SparkRenderer`, the store (`TileStore.dispose`, which aborts its in-flight
  tile fetches and drops its queue), then `super.dispose()`. After `dispose`,
  the layer reports no status. A load that finishes or fails afterwards is
  dropped silently; a mesh it made is disposed.
- **No DAG node.** Nothing depends on the splats.
- `SplatStatus`: `{ state: "idle" | "loading" | "ready" | "error"; known:
  number; loaded: number; loading: string[]; errors: { id: string;
  message: string }[]; platformBudget: number | null; platformScale:
  number | null }`. `known` counts
  captures found in fetched tiles and not unloaded since; `loaded` counts the
  captures held now; `loading` is the ids loading now, in the order they
  started (revision 15; it was one id or `null`). `platformBudget` is Spark's
  `defaultSplatTarget()` once Spark has loaded, `null` before.
  `platformScale` (revision 22) is the platform scale once Spark has
  loaded, `null` before: `SPLAT_DESKTOP_BUDGET_SCALE` (2) when Spark's
  `isMobile()` is false, 1 when it is true.
  `idle`: none known. `loading`: at least one is loading. `ready`: none loading, and
  at least one not failed. `error`: every known capture failed. One failure
  goes into `errors` and does not stop the others.
- `SplatStatus.pages` (revision 20): `{ resident: number; wanted: number;
  requested: number } | null` (`requested`, revision 21), the page pool's
  count for the current view (*Loading indicator*). `null` before Spark's
  renderer and its pager exist. `SplatStatus.refining` (revision 21):
  `boolean`, Spark's LoD not yet settled; `false` before the pager exists.

## Picking a tile — `probe(lng, lat)` (revision 19)

The mount's one extra member. `probe(lng, lat): SplatProbe | null`, with
`SplatProbe = { id: string; scans: string[] }`, names the capture whose
square holds the point, from the captures the layer knows (found in fetched
tiles and not unloaded since: `SplatStatus.known`, loaded or not). It is
synchronous and fetches nothing.

- **The square.** A capture covers `captureSizeM × captureSizeM` of its own
  units about its origin, its sides along its local axes. The point is moved
  into the capture's local frame by the placement's inverse: its offset from
  `lngLat` in true metres east and north, rotated by `headingDeg` (local +y is
  `headingDeg` clockwise from north) and divided by `scale`. It is inside when
  `|x| ≤ captureSizeM / 2` and `|y| ≤ captureSizeM / 2`. A pure function,
  `captureAt(splats, lng, lat, sizeM)` in `schema.ts`, beside the reading;
  the inverse itself is `captureLocal` in `frame.ts`, beside `placeCapture`,
  so the pick and the drawing share one placement.
- **On an edge** two squares hold the point; the one whose origin is nearer
  in true metres wins, ties by `id`. Where scans once overlapped as separate captures (a
  hand-written `georef.csv`), the same rule picks one.
- **Nothing there**, or nothing known: `null`.
- **Where the point is.** The host passes the click's `lngLat`, MapLibre's
  ground point under the cursor (the map has no terrain). On a pitched view a
  click on a splat surface above the ground names the tile under the ground
  point behind it, not necessarily the one the surface belongs to. Picking
  the splat itself (a GPU or a ray pick against Spark) is out of scope.
- **The host** (`useMapEngine`'s click handler) probes only while the layer
  is visible, as it probes sunlight and temperature, and hands the result to
  `App`. Clicking also does whatever it did before (the tree card, the
  sunlight and temperature probes); the four are independent.
- **The panel** shows two lines under the State line, while the layer is
  visible and after a click: `Tile` — the id, or `none here` for `null` —
  and, when there is a tile, `Scans` — the names, comma-separated, or
  `unknown` for `[]`. Hiding the
  layer clears them. They are `StatLine`s, the panel's existing component, so
  `ai/VISUAL_DESIGN.md` gains no rule. The pure formatting is
  `ui/splatPickText.ts`, as `splatStateText.ts` is the State line's.

## Loading indicator — pages for the view (revisions 20, 21)

What takes time is the page pool filling, not the captures loading: a
capture counts as loaded as soon as its `SplatMesh` exists (*Level of
detail*), and its root and detail chunks arrive afterwards through Spark's
pager. So the indicator counts pages.

- **Wanted.** At every LoD update Spark sets `pager.fetchPriority` to the
  pages the current view needs: the root (chunk 0) of every drawn capture,
  nearest first, then the detail chunks its traversal chose. Only the first
  `pager.maxPages` of them can ever be held (`driveFetchers` fetches nothing
  past the pool), so `wanted = min(fetchPriority.length, maxPages)`.
- **Requested** (revision 21). `fetchPriority.length` itself: what the view
  would hold if the pool were large enough. Measured 2026-12-10 on the
  remote stack's 96 tiles at the home view, 303 to 310 against the 128-page
  desktop pool: the pool, not the network, bounds the detail. Shown so the
  reader knows 100 % means the pool is full, not that the view has all it
  asks for. Revision 22 grows the desktop pool to 512 pages, which holds
  that; ` · n requested` still shows on a mobile pool, or a view that asks
  for more.
- **Resident.** Of those first `wanted` entries, the ones
  `pager.getSplatsChunk(splats, chunk)` finds in the pool. Spark gives a
  chunk its page when the fetch is processed, before its upload reaches the
  GPU at the next LoD update and well before a traversal draws from it, so
  the count reads full before the last detail draws: see *Refining*.
- **Refining** (revision 21). Each LoD traversal draws only from the pages
  that were in when it started, and takes 0.55–0.85 s at the 2.5 M desktop
  budget (measured 2026-12-10, Apple M4). So after the last page arrives,
  two or three more traversals run before the picture stops changing: 2–3 s
  in which the count already reads full. `SplatStatus.refining` is true
  while Spark's LoD has not settled, which is any of: the pager still
  fetching (`pager.isFetching()`), or holding work for Spark
  (`pager.hasQueued()`) for less than `SPLAT_QUEUE_GRACE_MS` (1000) with no
  fetch in flight, a traversal due (`sparkRenderer.lodDirty`), or one running
  (`sparkRenderer.lastLod !== sparkRenderer.currentLod`: Spark sets
  `lastLod` when a traversal starts and `currentLod` to it when it ends). In
  the measurement, the last traversal ended within 0.15 s of the last change
  on screen. `false` before the pager exists.
- **The queue's grace.** Spark consumes what `hasQueued()` reports at the
  start of its next traversal, a frame or so after a fetch settles. But a
  chunk whose fetch finds the pool with no page to give stays queued in
  `fetched` until another fetch settles (Spark 2.4.0's `processFetched`
  returns early), which in a still view with every wanted page in may be
  never. So queued work with no fetch in flight counts for
  `SPLAT_QUEUE_GRACE_MS` from when the layer first saw it so, then not. No
  timer is needed: while anything is queued Spark marks itself dirty every
  frame, so the layer recounts after each render.
- **The hold.** `refining` is also true until `requested` has not changed
  for `SPLAT_REQUESTED_HOLD_MS` (3000, in `constants.ts`). The layer keeps
  the time `requested` last changed, on the monotonic clock
  (`performance.now()`; the first count after a pager exists counts as a
  change, so a renderer rebuilt on a new context starts afresh), and sets a
  timer for when the hold ends, so a still view, which raises no `onDirty`
  and no render, still reports `refining` going false. When the timer fires
  the hold is over, whatever the clock reads. A new change restarts the
  timer; `dispose` and dropping Spark's renderer clear it. A
  traversal that leaves `requested` as it was does not restart it. So the
  plate fades 3 s after the last change in what the view asks for, or once
  Spark's LoD settles, whichever is later.
- **Pure.** `pageCount(fetchPriority, maxPages, isResident)` in `pages.ts`
  returns `{ resident, wanted, requested }`, and `lodRefining({ pending,
  lodDirty, traversing, holding })` the flag, `pending` being the fetch or
  the queue within its grace, and `holding` the hold above. They read nothing of Spark themselves,
  so the tests pass plain values.
- **When it is read.** On every `SparkRenderer` `onDirty`, after every
  `render` of the layer, and in every `report()`. Spark raises `onDirty`
  after a chunk fetch settles and after an LoD update, but only when it is
  not already dirty, and only a render clears that: a second event in the
  same frame (an LoD update setting a new `fetchPriority` right after a
  fetch) is dropped. The recount after each render catches it. The layer
  reports only when the count or `refining` changed, so a still, settled
  view sends no status. The members read are the pager's `fetchPriority`,
  `maxPages`, `getSplatsChunk`, `isFetching` and `hasQueued`, and the renderer's
  `lodDirty`, `lastLod` and `currentLod`. They are public in Spark's types
  but not documented API, which Spark's exact pin (revision 14) protects. A
  Spark upgrade must recheck them.
- **The count moves both ways.** The LoD tree unfolds as it loads: a chunk's
  children are known only once it has arrived, so `wanted` grows while
  detail streams in, and the percentage can step back (e.g. 40/50, 80 %, then
  52/90, 57 %). The indicator shows the counts as they are, so the
  percentage always matches the two numbers beside it. A move of the camera
  changes the wanted set, so the counts restart from what the new view needs.
- **Shown** while all hold: the layer is visible, the zoom is at least
  `minZoom`, and any of: `SplatStatus.state` is `loading`, `pages` is not
  `null` and `resident < wanted`, or `refining` (revision 21). Hidden
  otherwise, with the 150 ms fade
  `ai/VISUAL_DESIGN.md` gives anything appearing over the map.
- **Text.** (The examples are on a 128-page pool, as on other mobile.)
  `Gaussian splats 73% · 93/128 pages`, then, when `requested >
  wanted`, ` · 303 requested` (revision 21), then, while `refining` with
  every wanted page resident, ` · refining` (revision 21): `Gaussian splats
  100% · 128/128 pages · 303 requested · refining`. While pages are still
  missing `refining` is not shown: the count already says it. The
  percentage is `floor(100 · resident / wanted)`, so it never reads 100 %
  while a page is missing. With `pages` `null` or `wanted` 0 (Spark still importing, or no
  LoD update yet): `Gaussian splats` alone. The pure formatting, and the
  shown/hidden rule, are `ui/splatProgressText.ts`, returning the text or
  `null` for hidden. While captures are still `loading` with every wanted
  page resident it reads `100% · n/n pages`. While the plate fades out it
  keeps the last text it showed.
- **Where.** A plate centred at the top of the viewport, between the two
  toolbars: the spinner, then the text, 11px, on the `--panel` surface with
  a `--border-subtle` border, as the attribution plate. `pointer-events:
  none`, so drag, zoom and a tile click pass through it.
- **A chunk that keeps failing** keeps the plate up: Spark retries it, and
  `resident` stays below `wanted`. Accepted; the State line and the console
  carry the error.
- **Unchanged:** what loads, what is drawn, the panel's State line, the
  settings, the pool's size.

## The GeoLibre record — `splatRecord(settings)`

```ts
{
  id: SPLAT_LAYER_ID,                 // "threejs-splat"
  name: "Gaussian splats · three.js",
  type: "gaussian-splat",             // the real LayerType; inert on this path
  source: {},                         // the layer fetches its own tiles and files
  visible: settings.visible,
  opacity: settings.opacity,
  style: { ...DEFAULT_LAYER_STYLE },
  metadata: {
    customLayerType: "threejs",
    nativeLayerIds: [SPLAT_NATIVE_LAYER_ID],
    paintMode: "plugin",
  },
}
```

All captures share one record and one custom layer, because Spark sorts them
together in one draw. They are shown, hidden and faded together.

### Stacking

The host mounts and syncs `splat` **last**, after `tree`. Splats are
translucent and write no depth, so they draw after every opaque layer and are
tested against its depth: buildings and tree meshes in front hide them. AO's
composite multiplies what was drawn before it, so it never darkens a splat.

## Settings — `SplatSettings`

| field | type | default | UI |
| --- | --- | --- | --- |
| `visible` | `boolean` | `false` | panel "Gaussian splats", checkbox "Captures"; and the "Gaussian splats" entry in the map's layer menu |
| `opacity` | `number` in [0, 1] | `1` | slider "Opacity", 10–100 % in 2 % steps (as the tree meshes'), applied as `SplatMesh.opacity` |
| `minZoom` | `number` | `15` (`SPLAT_MIN_ZOOM`) | none; a constant the host may pass. The panel shows it, `StatLine` "Captures from" `z15`, as the trees show theirs |
| `lodSplatCount` | `number \| null` | `null` | checkbox "Platform budget" (checked = `null`), and when unchecked a slider "Budget", 0.25–10 M splats in 0.25 M steps |
| `lodSplatScale` | `number` in [0.1, 4] `\| null` | `null`, the platform scale (revision 22; `1`, Spark's own, before) | slider "Budget scale", ×0.1–×4 in 0.05 steps |
| `snapToGround` | `boolean` | `true` | checkbox "Snap tiles to ground", after "Opacity" |
| `sortRadial` | `boolean` | `true` | checkbox "Radial sort", after "Budget scale" |
| `coneFoveate` | `number` in [0.1, 1] | `0.4` | slider "Edge detail", ×0.10–×1.00 in 0.05 steps, after "Radial sort" |

`snapToGround` chooses the height each capture is lowered by (*The ground*,
*The shared ground*): checked, its own `groundZ`, so each tile's ground is on
the map's; unchecked, `SPLATS.sharedGroundZ` for all, so the tiles keep their
relative heights and meet without steps. It moves only z: position, heading,
scale and the stretch are the same either way.

- Not a GeoLibre concept, so not on the paint bridge. The mount pushes it
  with `layer.setSnapToGround(snap)`, only when it changed.
- The layer keeps it, re-places every held capture with `placeCapture`, as a
  rebase does, and requests a frame. A capture loaded later is placed with
  the current value. Nothing is fetched or unloaded for it.
- The checkbox's title: "Checked: each 100 m tile is lowered by its own
  ground, so it stands on the map, with a step where neighbouring grounds
  differ. Unchecked: all tiles are lowered by one height, so they meet
  without steps but may float or sink up to about a metre."

`lodSplatCount` and `lodSplatScale` are `SparkRenderer`'s own fields
(<https://sparkjs.dev/docs/spark-renderer/>). Spark draws at most
`(lodSplatCount ?? its platform default) × lodSplatScale` splats per frame, from
every loaded capture's LoD tree together. The platform default is Spark's
`defaultSplatTarget()`: 2.5 M on desktop, 1.5 M on iOS, 1 M on Android, less on
headsets. `null` keeps that default, so the same setting suits every device.

`lodSplatScale` `null` (revision 22) is the platform scale:
`SPLAT_DESKTOP_BUDGET_SCALE` (2) on desktop, Spark's own 1 on mobile, chosen
by Spark's `isMobile()` as the pool is. Desktop draws twice Spark's budget,
5 M; mobile keeps Spark's, which it can afford less. The layer resolves it,
`lodSplatScale ?? platformScale`, wherever it sets Spark's field.
The slider shows `lodSplatScale ?? platformScale`, and 1 before Spark has
loaded; moving it sets a number, which then holds on every platform. There
is no checkbox to go back to `null`: reloading the page does.

- They are not GeoLibre concepts, so they are not on the paint bridge. The
  mount pushes them with `layer.setLod(lodSplatCount, lodSplatScale)`, only
  when one of them changed.
- The layer applies them to the `SparkRenderer` if there is one, and passes
  them to its constructor when Spark is first loaded or the context changes,
  so a value set before any capture loads is not lost.
- Spark compares the budget every frame and redoes the LoD when it changes, so
  a new value shows at the next frame. The layer requests that frame.
- The panel shows the effective budget, `StatLine` "Drawn per frame": e.g.
  `2.5 M × 2.00 = 5 M`. Before Spark has loaded, neither platform value is
  known, and it reads `auto × auto` (with a number set, `auto × 1.50`).
  The line and the slider's value are `ui/splatBudgetText.ts` (revision 22),
  pure, so they are tested.

`sortRadial` and `coneFoveate` are also `SparkRenderer`'s own fields, and
their defaults are Spark's (`SPARK_SORT_RADIAL`, `SPARK_CONE_FOVEATE`, which
both `DEFAULT_SPLAT_SETTINGS` and the layer start from), so leaving them alone
draws what revision 16 drew. The slider's range is
`SPLAT_CONE_FOVEATE_RANGE`.

- **`sortRadial`**: checked, Spark sorts splats by their distance from the
  camera, which is steadier while the view rotates; unchecked, by depth along
  the view direction, the order most captures are trained with, which can be
  more accurate from some viewpoints.
- **`coneFoveate`**: Spark's LoD keeps full detail within a 90° cone along the
  view direction (`coneFov0`) and lowers it smoothly to `coneFoveate` at the
  120° cone's edge (`coneFov`), and to `behindFoveate` (0.2) behind the
  camera. Spark's 0.4 can make the screen's edges visibly coarser at the map's
  field of view; 1 keeps full detail out to 120°. A higher value spends more
  of the same budget at the edges, so the centre may be slightly coarser.
  `coneFov0`, `coneFov` and `behindFoveate` stay Spark's.
- Not GeoLibre concepts, so not on the paint bridge. The mount pushes each,
  only when it changed, with `layer.setSortRadial(sortRadial)` and
  `layer.setConeFoveate(coneFoveate)`.
- The layer keeps both, sets them on the `SparkRenderer` if there is one, and
  passes them to its constructor when Spark is first loaded or the context
  changes, as it does the budget.
- **Spark does not redo its work for these alone while the camera is still**
  (checked in the 2.4.0 package): it re-sorts only when the view moves or
  its splats change, and redoes the LoD only when `lodDirty` is set. So on a
  change the layer also, through Spark's public fields:
  `sortRadial` → resets `sortedCenter` to Spark's initial value (every
  component −∞), so the next frame regenerates and re-sorts in the new order;
  `coneFoveate` → sets `lodDirty = true`, so the next frame redoes the LoD.
  In both cases the layer requests that frame, and then `onDirty` carries on
  as usual. The map still reaches `idle` once both are done.
- The checkbox's title: "Spark's sortRadial. Checked: splats are sorted by
  distance from the camera, steadier while rotating. Unchecked: by depth
  along the view, as most captures are trained; can be more accurate from
  some viewpoints."
- The slider's title: "Spark's coneFoveate: the detail kept at the edge of
  the view, relative to its centre. 1 keeps full detail to the edges; lower
  is faster."

Off by default, so nothing is fetched until it is asked for. The panel shows
the state (`zoom in to z15`, `none in view`, `loading <id> (n/m)` with one
loading or `loading k (n/m)` with several, `n/m loaded · d drawn · k failed`).
`· d drawn` appears only when fewer than the loaded captures are drawn
(*Drawn*); `SplatStatus` gains `drawn`, the number drawn. The map's credit
line shows `SPLATS.attribution` while a capture is drawn, as it does the tree models' credit.

## Invariants

1. `ThreeSplatLayer` is a `ThreeLayer`, declares no `prerender`, and draws only
   inside `pass` (rule 7 and its guard, unchanged).
2. `decomposeCamera` returns a `V` with det +1 and `P · V` equal to its input
   up to a positive scale, and `P`'s `w` row is exactly `(0, 0, −1, 0)`.
3. Only `onDirty` and the base class's own events request a repaint. With the
   camera still and no load running, the map reaches `idle`.
4. Spark is never imported, and no tile or file is fetched, while the layer is
   hidden or below `minZoom` and nothing has been loaded before.
5. One reading of a capture (`splatOf`), in `schema.ts`. A capture's origin
   comes from its `lng`/`lat` properties, never from tile geometry.
6. The attribution is in the map's credit line whenever a capture is drawn.
7. One copy of `three` (`npm ls three` lists one version).
8. infra: a bad `georef.csv` row fails the whole splat load, and the tree
   load is unaffected by it. So does a capture without its `<stem>-lod.rad`
   header (`build-lod.sh` checks the chunks).
9. What the layer holds is bounded by Spark's page pool and
   `SPLAT_MAX_CAPTURES`, not by the captures in infra: no capture's whole file
   is ever fetched, and no more than 256 are loaded.
10. At most `drawLimit`, 0.3 of the page pool, of the loaded captures are
    drawn, so roots never hold more than 0.3 of the pool (*Drawn*).
11. The camera handed to `renderer.render` is a `THREE.PerspectiveCamera`
    whose `projectionMatrix` is `decomposeCamera`'s `P` for that frame; the
    layer never calls `updateProjectionMatrix` (*The camera object*).

## Tests

- `lib/three/decomposeCamera.test.ts`: round-trip on synthetic perspective ×
  rigid matrices, including off-centre principal points; throws on a
  reflected input, a sheared depth row, and non-finite input. **Fixtures**: the
  18 `mainMatrix` captures from the spike (MapLibre 6.10.0), each times its
  `mercatorFrame`, decompose with relative round-trip error < 1e-12.
- `lib/tiles/grid.test.ts`: `trueMetreAxes` at 0°, 25.04° and 60° against
  values computed outside the app (to 1e-9), and the equator's closed forms
  (`R/a`, `R·a/b²`). For every latitude, east < 1 and east < north. North is
  not always over 1: M passes R near 48°.
- `lib/tiles/origin.test.ts` and `sources.test.ts`: `VITE_FILES_URL`'s
  default, a valid value and the rejected ones, and the `SPLATS` URLs built
  from it (`src/lib/tiles/specs/origins.md`). The `Range` round trip is
  `infra/test/files.sh`'s.
- `splat/schema.test.ts`: `splatOf` on valid and on each kind of invalid
  feature, including a missing, non-finite or out-of-range `lng` or `lat`.
  Given a geometry 0.3 m from its `lng`/`lat`, `splatOf` takes the properties
  to the last bit. A real MVT carrying the `splats` layer's properties
  (`lng`/`lat` as doubles, written with `pbf`'s `PbfWriter` in the test,
  since no MVT encoder is a dependency), decoded through `decodeMvt` at z14, gives back `lngLat` equal to the
  encoded doubles; `lodUrlOf` (the stem, only the last extension, a stem already
  ending in `-lod`, encoding); `splatsIn` deduplicates. `planTiles` is tested in `lib/tiles/frame.test.ts`.
- `splat/frame.test.ts`, on plain numbers, with the stretch evaluated on the
  CPU: `similarity` maps a local point to the east/north the loader's solve
  predicts, for several headings, and keeps up as up and is a proper rotation
  (det > 0); `placeCapture`, matrix then stretch, maps local +x to
  `east·scale` and +y to `north·scale` at heading 0, equals `translation · k ·
  diag(east, north, 1) · similarity` off the anchor, keeps up unstretched,
  puts the origin at the capture's Mercator offset (north up, −`groundZ`
  times `scale · k`), draws local z = `groundZ` on the map's ground to 1e-9
  at scales 1, 1.00013 and 1.02, leaves the origin fixed under the stretch,
  and with a shared ground `g` given instead puts the origin −`g · scale · k`
  and draws local z = `g` on the map's ground, the x, y, rotation and axes
  unchanged; keeps a capture's size in
  metres from anchors at different latitudes, and has det > 0 at any
  heading; `rebased` stays within `SPLAT_REBASE_M` and moves past it.
- `splat/residency.test.ts`, on plain captures and views: each capture is
  queued once; `next` gives the queued capture nearest the view it is given,
  so a capture offered after a move, nearer the new view, loads before one
  offered earlier for the old view, and equal distances keep the offered
  order; up to `SPLAT_LOAD_CONCURRENCY` load at once and the next waits until
  one is `done` or `failed`, which may come in any order; `loading` lists the
  ids in the order they started; a capture still loading counts toward
  `SPLAT_MAX_CAPTURES` and is never evicted; `settle` forgets a loading
  capture past `SPLAT_KEEP_M`, whose `done` then says it is not wanted, which
  holds its concurrency slot until then and is not counted or listed in
  `loading`, and whose late failure records no error; a failed capture
  stays known and counted, and is not retried; past `SPLAT_MAX_CAPTURES` a
  nearer capture evicts the farthest and a farther one waits, and the
  evicted one is found again; a whole mosaic of 64 tiles, 100 m apart, loads
  with none evicted; `settle` forgets loaded and queued captures past
  `SPLAT_KEEP_M` and keeps the rest; `clear` returns what was loaded.
  `drawn(view, limit)`: every loaded capture when there are `limit` or
  fewer; otherwise the `limit` nearest `view`, with ties in the order they
  finished loading; never a capture queued or still loading; a different
  view gives a different set; a 95-tile mosaic (10 × 10 tiles 100 m apart,
  less 5) with `limit` 64 draws the 64 nearest its centre.
- `splat/index.test.ts`: `splatStatus` is `loading` while `loading` is
  non-empty, whatever else holds.
- `splat/records.test.ts`: the record's shape.
- `splat/pages.test.ts` (revision 20): `pageCount` counts only the first
  `maxPages` entries as wanted, and of them those `isResident` holds; none
  resident; all resident; an empty list gives `{ 0, 0, 0 }`; `requested` is
  the whole list's length (revision 21). `lodRefining` (revision 21) is
  true for each of `pending`, `lodDirty`, `traversing` and `holding`
  alone, and false with none.
- `splat/mount.test.ts` (revision 20), with the fake Spark's renderer
  carrying a fake pager: `pages` is `null` before Spark loads and before
  the pager exists; an `onDirty` after a page becomes resident reports the
  new pair; an `onDirty` with nothing changed reports nothing; a page made
  resident without an `onDirty` is reported after the next render, and a
  render with nothing changed reports nothing. Revision 21: `refining` is
  `false` before the pager exists; it follows a fake pager's `isFetching`
  and the fake renderer's `lodDirty`, `lastLod` and `currentLod`, and a
  change in it alone is reported. The hold, on fake timers: with Spark
  settled, `refining` stays true for `SPLAT_REQUESTED_HOLD_MS` after
  `requested` last changed and is reported false when it ends, with no
  `onDirty` or render; a change within the hold restarts it; a recount
  with `requested` unchanged does not; `dispose` leaves no timer. The
  queue's grace: queued work with no fetch in flight is `refining` until
  `SPLAT_QUEUE_GRACE_MS` after it was first seen, then not; a fetch in
  flight is `refining` however long.
- `ui/splatProgressText.test.ts` (revision 20): hidden when the layer is
  off, below `minZoom`, or idle with every wanted page resident; shown while
  `loading` with `pages` `null` (`Gaussian splats`), and with
  `resident < wanted` (`Gaussian splats 73% · 146/200 pages`); the
  percentage is floored (199/200 reads 99 %). Revision 21: shown while
  `refining` with every page in, reading `· refining`; ` · n requested`
  only when `requested > wanted`; no `· refining` while pages are missing;
  hidden once settled with every page in.
- `ui/splatBudgetText.test.ts` (revision 22): "Drawn per frame" reads
  `2.5 M × 2.00 = 5 M` with desktop's platform values and `1.5 M × 1.00 =
  1.5 M` with iOS's; `auto × auto` before Spark has loaded, and a set count
  or scale as set (`auto × 1.50`); a set count and scale hold on any
  platform. The slider shows the setting, else the platform's scale, else 1
  before Spark has loaded.
- `ui/splatStateText.test.ts`: the panel's State line, `loading <id>` with one
  loading and `loading k` with several; `· d drawn` only when `drawn` is
  less than `loaded`.
- `splat/mount.test.ts` on the fake map, with Spark and the store stubbed:
  bridge registration and clearing, `update` pushes only changes,
  `ensureAdded` after a style drop, dispose order, dispose aborting a tile
  fetch still in flight, "exposes exactly its
  members", nothing fetched or imported while hidden or below `minZoom`,
  `SPLAT_LOAD_CONCURRENCY` loads in flight at once (with the fake Spark's
  `initialized` held open), and a load that finishes out of order is added to
  the scene when it finishes; a `moveend` alone (no `idle`) plans the new view
  and starts loading the capture nearest it before captures queued for the
  old view; a `moveend` with nothing new requests no frame, and one while
  hidden or below `minZoom` fetches and imports nothing; each mesh paged from
  its `.rad`, the `SparkRenderer` made with `numLodFetchers:
  SPLAT_LOD_FETCHERS`, also when rebuilt on a new context, `pagedExtSplats:
  true`, a 512-page pool on desktop and Spark's default on mobile, and the
  cleanup timeout left at its default; and status for one failure
  among several; a capture still loading when a settled view puts it past
  `SPLAT_KEEP_M` is disposed when it finishes and never added; no status after
  `dispose`, even from a load that fails later; Spark imported once, and again
  after a failed import. The shared ground: `update` calls `setSnapToGround` only when
  `snapToGround` changed, and the initial value, `true` or `false`, reaches
  the layer; the layer re-places every loaded capture, and one loaded
  later, by z alone. Drawn (with the fake renderer's `maxPagedSplats` set
  to a few pages): once more captures have loaded than `drawLimit`, only the
  nearest `drawLimit` meshes are visible and the rest are in the scene but
  hidden; `drawLimit` follows the renderer's `maxPagedSplats` (desktop's
  own 512 pages give 153, 96 give 28) and is `null` before the renderer
  exists; a `moveend` toward the hidden ones shows them and hides the
  farthest, and requests one frame; a `moveend` that changes no visibility
  requests none; a nearer capture that finishes loading hides the farthest
  drawn one; a capture that finishes loading while the layer is hidden stays
  hidden until the next plan picks it; status reports `drawn`. Quality:
  `update` calls `setSortRadial` and
  `setConeFoveate` only when each changed; the initial values reach
  `SparkRenderer`'s constructor (and Spark's defaults, `true` and `0.4`, are
  `DEFAULT_SPLAT_SETTINGS`'); a change after Spark has loaded sets the
  field, resets `sortedCenter` (for `sortRadial`) or sets `lodDirty` (for
  `coneFoveate`), and requests one repaint; a value set before Spark loads
  reaches the constructor; a new context remakes the renderer with the
  budget, `sortRadial` and `coneFoveate` as they are then. Budget scale
  (revision 22): `lodSplatScale` `null` reaches Spark as 2 when `isMobile()`
  is false and 1 when true, on construction and on `setLod`; a number
  reaches it as is on either; status reports `platformScale`, `null` before
  Spark has loaded; `DEFAULT_SPLAT_SETTINGS.lodSplatScale` is `null`. Unloading: a capture past `SPLAT_KEEP_M` on a settled view is
  removed, disposed and forgotten, one within it stays, and it loads again
  when its tile returns; nothing is unloaded while hidden; past
  `SPLAT_MAX_CAPTURES` a nearer capture unloads the farthest and a farther
  one waits; `SPLAT_KEEP_M` exceeds the farthest planned tile. The frame: across draws at different centres a mesh's matrix does
  not change, only the camera; `viewSettled` moves the anchor past
  `SPLAT_REBASE_M` and not within it, and the capture still lands where
  MapLibre projects it after the move. True metres: each mesh is created
  with a world modifier that stretches about its origin by its own latitude's
  `trueMetreAxes` and leaves up alone, and the end-to-end projection lands true
  metres (each point through the mesh matrix and then the modifier) where
  MapLibre puts the capture's lng/lat plus `east·`/`north·` true metres. The
  fake Spark's `dyno` evaluates the block on the CPU for this.
- Structure guards: the host allowlist gains `mountSplat` and `SplatSettings`
  only; `SPLATS` is the only place `/3dgs/` or `/3dgs-lod/` appears.
- infra: `test/run.sh`, the cases under *The `splats` table and its
  loader*; `test/splat-mosaic.sh` and `test/voxel-quality.sh`
  (`infra/specs/splat-mosaic.md`, `infra/specs/voxel-quality.md`);
  `test/build-lod.sh` (`infra/specs/build-lod.md`).

In the browser: each tile renders upright at its place and keeps its shape at
high pitch and any bearing; the mosaic matches the OSM footprints at zoom 19;
buildings in front hide it; it survives a basemap swap; after a pan the map
goes idle and sunlight/AO recompute. Neighbouring tiles meet with no gap or
step at their shared edge, and where the scans once overlapped (KY0917A over
KY0917C, and KZ0918-093638, -095308 and -101007-1/-2) a surface is drawn once,
not once per scan. Against the live Martin, every capture's decoded z14
`lngLat` equals the table's `lng`/`lat`. Revision 18 is measured with the
same Playwright run as its *Why* (the home view, then three pans and a zoom
to z19, every `.rad`/`.radc` request recorded, against the remote stack). It
passes when the root chunks fetched (`-lod-0.radc`) number `drawLimit`, the
detail chunks fill the rest of the pool (64 on desktop, against 33), and the
zoom to z19 fetches more than the 6 chunks it did before. Screenshots of the
home view before and after show which far tiles no longer draw. The
results are recorded under *Drawn*. The measurements of *Level of
detail* (first draw, fps orbiting, memory, how coarse a still view is) are
repeated with every tile loaded, on desktop and on iOS, and recorded here.

- Revision 23: `mount.test.ts` — after a draw, the camera handed to the fake
  renderer is a `THREE.PerspectiveCamera`; its `projectionMatrix` equals
  `decomposeCamera(…).projection` for that frame and
  `projectionMatrixInverse × projectionMatrix` is the identity; after a
  second draw at another view it holds the new `P`, not one built from
  `fov`/`aspect` (which would differ: three's default `PerspectiveCamera`
  is 50°, aspect 1); a spy on `PerspectiveCamera.prototype` sees no
  `updateProjectionMatrix` call on the layer's camera across both draws. The
  existing end-to-end projection tests pass unchanged.
- Revision 19: `schema.test.ts` — `splatOf` reads `scans` (`"A;B"` →
  `["A", "B"]`, `" A ; B "` trimmed, `""` → `[]`) and rejects a missing
  `scans`, a non-string, `"A;;B"`, `"A;"` and `"A;B; A"`; `captureAt` — the centre, just
  inside and just outside each side of an unrotated square, a square at
  heading 359.38° and scale 1.00013 (a point inside only once rotated), the
  shared edge of two neighbours (the nearer origin wins, then the id),
  nearer measured in true metres where the two scales differ, an empty list
  → `null`. `frame.test.ts` — `captureLocal` undoes `placeCapture`, stretch
  included. `mount.test.ts` — "exposes exactly its members" lists
  `probe`; `probe` returns `null` before any tile is fetched, and names the
  capture and its scans once the fake tile store holds it. `ui/
  splatPickText.test.ts` — a probe is a tile pick and `null` an empty one,
  `null` → `none here`, `[]` → `unknown`, names
  joined by `, `. infra: see `infra/specs/splat-mosaic.md`, revision 3.

## Documentation changes, with the implementation

- `app/CLAUDE.md` folder map (`splat/`), and the count of three.js layers.
- `src/lib/three/specs/spec.md`: `decomposeCamera`; the class list.
- `src/lib/mount/specs/spec.md`: the factory row; the host's mount order.
- `src/lib/tiles/specs/spec.md` and `specs/proxy.md`: `SplatSource`, `SPLATS`,
  the `/files` proxy (since removed with `proxy.md`; `specs/origins.md`).
- `ai/DECISIONS.md`: Spark in a `ThreeLayer` over `maplibre-gl-splat`;
  splat metadata in PostGIS and files from a static service. Revision 15
  adds an entry: captures plan on `moveend` and load nearest-first and
  several at a time (`SPLAT_LOAD_CONCURRENCY`), with Spark at
  `SPLAT_LOD_FETCHERS` chunk fetchers, superseding one-at-a-time loading in
  found order.
- `app/CLAUDE.md`: `lib/three`'s line names the `viewMoved` hook (revision 15).
- `ai/STACK.md`, `ai/ARCHITECTURE.md`, `ai/WORKFLOWS.md`: Spark, the `files`
  service, adding a capture (cleaning a scan, re-running the mosaic and
  building the tiles' LoD trees).
- `ai/DECISIONS.md` (revision 18): only the nearest `drawLimit` loaded
  captures are drawn, half the page pool, because Spark pins every drawn
  mesh's root page; a count, not a radius. It rules out drawing every
  loaded tile. Revisit if Spark gains mesh culling or root eviction, or if
  overviews of the whole mosaic must show every tile.
- `app/CLAUDE.md` folder map: `residency.ts` also decides which loaded
  captures are drawn.
- `infra/CLAUDE.md`, `infra/README.md`: the table, `georef.csv` and the
  loader's checks on it, the `splats` names, `FILES_PORT`.

- Revision 20: `app/CLAUDE.md` folder map (`splat/pages.ts`,
  `ui/splatProgressText.ts`); `ai/VISUAL_DESIGN.md`, *Text drawn over the
  map* and *Map gestures are the map's*: a second plate over the viewport,
  the splat loading indicator, top-centre and pointer-transparent; a
  2026-12-10 entry in `ai/DECISIONS.md`: the indicator counts the pager's
  pages for the view rather than captures or bytes, because a capture is
  "loaded" before any of its data arrives, and the counts are shown raw
  (moving both ways) rather than held monotonic, so the percentage matches
  them.

- Revision 21: `ai/DECISIONS.md`, a 2026-12-10 entry: the indicator stays
  up through Spark's refinement, read from its LoD state, rather than
  hiding on a full pool; the pool's shortfall is shown, and the pool kept at
  128 pages; `ai/VISUAL_DESIGN.md`'s indicator example text.

- Revision 22: `ai/DECISIONS.md`, a 2026-12-10 entry: the desktop pool
  goes to 512 pages (1 GB each side), `SPLAT_ROOT_SHARE` to 0.3 and the
  default `lodSplatScale` to `null`, the platform scale (2 on desktop, 1 on
  mobile), trading memory for detail; it supersedes
  revision 16's 128 pages and revision 18's half the pool, each marked
  superseded in part. `ai/ARCHITECTURE.md` (the pool's pages and
  `drawLimit`) and `app/CLAUDE.md`'s line for `residency.ts`. The comments on
  `SPLAT_DESKTOP_POOL_PAGES`, `SPLAT_ROOT_SHARE` and `SPLAT_MAX_CAPTURES` in
  `constants.ts`. `app/CLAUDE.md` folder map: `ui/splatBudgetText.ts`, the
  panel's "Drawn per frame" line and the "Budget scale" slider's value, moved
  out of `App.tsx` so they are tested. `ai/VISUAL_DESIGN.md`'s indicator
  example names the pool it is on.

## Open items

1. **The page pool with the mosaic.** Every tile drawn holds a root page.
   Measured 2026-11-30, the remote stack's 95 tiles held 95 of the desktop
   pool's 128 pages (*Drawn*). Revision 18 caps the drawn tiles at half the
   pool; revision 22 grows the pool to 512 pages and lowers the share to
   0.3, leaving 359 pages for detail. Still open: whether 1 GB each side is
   affordable on the machines the app targets, and whether 0.3 hides too
   many far tiles in a wide view. If 1 GB is too much, the option is a
   smaller desktop pool (256 pages, 512 MB each side; measured at a 0.5
   share: 161 detail pages instead of 33); if too many far tiles hide, a
   larger `SPLAT_ROOT_SHARE`. Each is a spec change.
2. **Seams between voxel winners** (`infra/specs/splat-mosaic.md`, *Open
   items*): neighbouring 1 m voxels won by different scans show those scans'
   misalignment as a step.
3. **`FILES_PORT` default `3080`** (decided). Free on the development machine;
   it avoids `3000` and the remote host's `3001`. Check the remote host before
   deploying, and before publishing it there with `PUBLISH_ADDR`
   (`infra/specs/network-access.md`): another machine's frontend then uses
   that port in its URLs.
4. **`SPLATS.attribution`** is a placeholder (`3DGS captures`) until the
   captures' credit is known.
5. **`SPLAT_ROOT_SHARE`, and where distance is measured from** (approved
   as drafted: 0.5, from the view's centre; revisit with measurements;
   revision 22 lowers it to 0.3). 0.5:
   it doubles the detail pages on desktop (33 → 64) and hides the farthest
   31 of the remote stack's 95 tiles in any view that shows them all.
   Distance is from the view's centre, as loading's is. At high pitch the
   camera's ground point is behind the centre, so tiles just behind the
   camera may be drawn while tiles near the horizon are hidden. Measuring
   from the camera's ground point instead is the alternative.

## Changes in revision 23

- **The layer's camera is a `THREE.PerspectiveCamera`**, not a plain
  `THREE.Camera` (*The camera object*). Its matrices are set from
  `decomposeCamera` as before, plus `projectionMatrixInverse`;
  `updateProjectionMatrix` is never called.
- Why: Spark 2.4.0 computes its LoD pixel limit only for a
  `PerspectiveCamera` (`SparkRenderer.driveLod`). With `THREE.Camera` the
  limit was 0, so the traversal refined far tiles into splats smaller than
  a pixel, which took budget and pages from nearer detail. It is the
  `spark-3dgs-tiles` skill's rule, and one of the gaps the 2026-12-09
  decision in `ai/DECISIONS.md` lists.
- Expected, not yet measured: in a view reaching the horizon, the far tiles
  use fewer splats and fewer detail chunks, and the close-up ones more. Up
  close the limit applies too: at z19 a pixel is about 0.27 m on the ground,
  coarser than the captures' finest splats, so the traversal may stop above
  the leaves and draw fewer splats than the budget. Whether that looks the
  same is what the measurement below checks.
- Unchanged: `decomposeCamera`, what loads and what is drawn, the pool, the
  budget, the settings, `SplatStatus`, the mount's members. `lodRenderScale`
  stays Spark's default (1) and is not a setting; exposing it is a separate
  change.
- In the browser, measured before and after with the same Playwright run as
  revision 18 (the home view at its pitch, three pans, a zoom to z19, every
  `.radc` request recorded, against the remote stack), plus the skill's
  console probe at the home view once settled: `wantedChunks`, root vs.
  detail pages, and the splats Spark draws. It passes when the close-up
  screenshots at z19 are no coarser than before, the far tiles at the home
  view still draw (no holes), the map still goes idle with the camera
  still, and fps orbiting is no lower. The numbers are recorded under
  *Level of detail*. If close-up detail does not improve, the change stays
  for correctness (`lodRenderScale` now works) and that is recorded too.
- Docs: a 2026-12-09 entry in `ai/DECISIONS.md` (the camera is a
  `PerspectiveCamera` so Spark's pixel limit applies; it rules out the
  plain `THREE.Camera`; revisit if Spark reads the limit from the
  projection alone), and the camera gap removed from the list in the
  earlier 2026-12-09 entry. The skill's `integration-maplibre.md` (§1) says
  the reference app uses `THREE.Camera`; that sentence changes to say it
  uses a `PerspectiveCamera` and points here, where the measurement is
  recorded once taken.

## Changes in revision 22

- **The desktop pool is 512 pages** (`SPLAT_DESKTOP_POOL_PAGES`), up from
  128: 1 GB on the GPU and 1 GB on the CPU, against 256 MB each (*Level of
  detail*). Revision 21 measured the view asking for 303–310 pages against
  128; 512 holds them.
- **`SPLAT_ROOT_SHARE` is 0.3**, down from 0.5 (*Drawn*). `drawLimit` is 153
  on desktop (against 64), 38 on other mobile (against 64) and 28 on iOS
  (against 48). On desktop both more tiles draw and more pages go to
  detail (359 against 64); on mobile, whose pool is unchanged, fewer tiles
  draw.
- **`lodSplatScale` starts at the platform scale** (*Settings*): `null` in
  `DEFAULT_SPLAT_SETTINGS`, resolved by the layer to
  `SPLAT_DESKTOP_BUDGET_SCALE` (2, a new constant) on desktop, so Spark draws
  5 M splats per frame there, and to 1 on mobile, which keeps Spark's
  budget. `SplatStatus` gains `platformScale` for the slider and "Drawn per
  frame". The slider's range is unchanged.
- Chosen by trying them in the browser, not yet measured.
- Unchanged: which captures load, unload or evict, `SPLAT_MAX_CAPTURES`,
  mobile's pool, the indicator, the mount's members.
- In the browser: on desktop, a wide view draws up to 153 tiles, up close
  the picture sharpens further, and the indicator's `requested` falls
  within the pool. Memory and frame rate to be checked against revision 21.

## Changes in revision 21

- **The indicator stays up until Spark's LoD has settled** (*Loading
  indicator*, *Refining*). Measured 2026-12-10 in the browser: the count
  read 128/128 two to three seconds before the picture stopped changing,
  because each traversal (0.55–0.85 s) draws only from pages in when it
  began. The 3 s `lodCleanupTimeoutMs` was ruled out: its one cleanup in
  that window changed no pixel.
- **The indicator names what the view would want beyond the pool**
  (`requested`, ` · n requested`): 303–310 pages against 128. The pool is
  not enlarged.
- `PageCount` gains `requested`; `SplatStatus` gains `refining`;
  `pages.ts` gains `lodRefining`.
- **Amended: the hold.** `refining` stays true until `requested` has been
  unchanged for `SPLAT_REQUESTED_HOLD_MS` (3 s), a new constant, on a timer
  the layer owns.
- **Amended in review: the queue's grace.** Work Spark holds queued with no
  fetch in flight counts for `SPLAT_QUEUE_GRACE_MS` (1 s) only, since a
  chunk fetched into a pool with no page to give stays queued until another
  fetch, and would keep the plate up indefinitely.
- Unchanged: what loads, what is drawn, the settings, the State line, the
  pool's size.
- In the browser: after a pan the plate reads `· refining` once the count
  is full, and fades within a fraction of a second of the last change on
  screen.

## Changes in revision 20

- **A loading indicator over the viewport** (*Loading indicator*): the
  percentage and `resident/wanted` pages for the current view, read from
  Spark's pager.
- `SplatStatus` gains `pages` (its type, `PageCount`, exported beside
  `SplatStatus`). A new pure module, `pages.ts`; the layer reads the pager
  on `onDirty` and after each render, and reports when the pair changes.
- *Level of detail* is corrected: `mesh.initialized` does not wait for the
  header in paged mode.
- Unchanged: what loads, what is drawn, the settings, the State line.
- In the browser: on a move to a new area the plate appears, counts climb
  (`wanted` growing as detail unfolds), and it fades once every wanted page
  is resident; a drag or a tile click through the plate still reaches the
  map; hiding the layer or zooming below `minZoom` hides it.

## Changes in revision 19

- **A click names the tile under it, and the scans it was built from**, in
  the Gaussian splats panel (*Picking a tile*).
- infra publishes which scans each tile was built from: `georef.csv` gains
  `SCANS`, the `splats` table a `scans` column, and Martin a `scans`
  property (`infra/specs/splat-mosaic.md`, revision 3). `splatOf` reads it
  into `Splat.scans`.
- `SplatSource` gains `captureSizeM` (100 in `SPLATS`), a dataset fact
  (rule 8), so the layer knows a capture's square without naming the mosaic.
- The mount gains `probe(lng, lat)` (the factory table, and
  `src/lib/mount/specs/spec.md`'s row). It is synchronous and fetches
  nothing. The host calls it from its click handler while the layer is
  visible.
- Unchanged: what loads, what is drawn, the settings, `SplatStatus`.
- Docs: `src/lib/mount/specs/spec.md` (the row, the click handler's list);
  `src/lib/tiles/specs/spec.md` (`SplatSource`); `app/CLAUDE.md` folder map
  (`ui/splatPickText.ts`; `schema.ts` holds `captureAt`); `infra/CLAUDE.md`
  (the `scans` property in the published interface); a 2026-12-01 entry in
  `ai/DECISIONS.md`: the scan list is published by infra as a property
  rather than read by the app from `mosaic.json`, which stays a report; the
  pick is a ground-point test, not a splat pick.
- In the browser: with the layer on, a click inside a tile shows its id and
  scans, matching `mosaic.json`'s `won_by` for it; a click between tiles
  shows `none here`; hiding the layer clears both lines.

## Changes in revision 18

- **Only the nearest `drawLimit` loaded captures are drawn** (*Which
  captures load*, *Drawn*). `drawLimit` is half Spark's page pool, from the
  renderer's `maxPagedSplats` and a new constant `SPLAT_ROOT_SHARE` (0.5): 64
  on desktop, 48 on iOS. The rest stay loaded but hidden
  (`mesh.visible = false`), and Spark returns their pages after 3 s.
- Why: Spark pins every drawn mesh's root page, so with 95 tiles 95 of 128
  pages were roots and detail stopped at 33 (measured, *Drawn*).
- `Residency` gains `drawn(view, limit)`. The layer applies it on every plan
  and after every load, and requests a frame only when a visibility changed.
- `SplatStatus` gains `drawn`. The State line reads `n/m loaded · d drawn`
  when some are hidden.
- Unchanged: which captures load, unload or evict, `SPLAT_MAX_CAPTURES`, the
  pool's size, `lodCleanupTimeoutMs`, and the settings. The mount gains no
  member.
- In the browser: a view showing more than `drawLimit` tiles no longer draws
  the farthest. Up close, more of the pool goes to detail.

## Changes in revision 17

- **Two settings, `sortRadial` and `coneFoveate`**, each `SparkRenderer`'s
  field of the same name, in the panel after "Budget scale": a checkbox
  "Radial sort" and a slider "Edge detail" (*Settings*). Defaults are
  Spark's (`true`, `0.4`), so nothing changes until they are moved.
- **A change shows with the camera still**: the layer resets Spark's
  `sortedCenter` or sets its `lodDirty`, so Spark re-sorts or redoes the LoD
  on the next frame, which the layer requests.
- The mount gains no member; `ThreeSplatLayer` gains `setSortRadial` and
  `setConeFoveate`.
- In the browser: with the camera still, toggling "Radial sort" and moving
  "Edge detail" to 1 each change the image within a frame or two, and the map
  goes idle afterwards.

## Changes in revision 16

- **`pagedExtSplats: true`** on `SparkRenderer`: the page pool holds float32
  centres (32 B per splat) instead of float16 (16 B), which removes the
  striping float16 rounding showed up close (*Level of detail*).
- **The desktop pool is 128 pages** (`SPLAT_DESKTOP_POOL_PAGES`), down from
  Spark's 256, so its memory stays 256 MB each on the GPU and the CPU. With
  the mosaic's 64 root pages that leaves 64 pages for detail, not 192, so
  distant tiles may be coarser and pages refetch more while moving (to be
  measured, *Open items*).
- **Mobile keeps Spark's page counts** (96 on iOS, 128 on other mobile), so
  its pool's memory doubles. Halving them would leave iOS 48 pages, fewer
  than the 64 root pages.
- The measurements in *Level of detail* were taken at 16 B per splat, before
  this revision.

## Changes in revision 15

Captures in view loaded late after a move, for four reasons, each fixed here.

- **The layer plans on `moveend`**, through a new `ThreeLayer` hook,
  `viewMoved` (`src/lib/three/specs/spec.md`). Before, it planned only on
  `viewSettled`, the map's `idle`, which also waits for every basemap,
  building and tree tile, so nothing new was looked up until all of them had
  arrived. Rebasing and unloading stay on `viewSettled`.
- **`Residency.next` chooses the queued capture nearest the current view.**
  Before, the queue kept the order captures were found in, so after a move
  the captures under the camera waited behind those queued for the earlier
  view.
- **Up to `SPLAT_LOAD_CONCURRENCY` (3) captures load at once**, where one did.
  `Residency` holds the loading ids as a set. `SplatStatus.loading` becomes
  `string[]`, and the panel reads `loading k (n/m)` when several load.
  `SPLAT_MAX_CAPTURES` counts the loading with the loaded.
- **`SparkRenderer` gets `numLodFetchers: SPLAT_LOD_FETCHERS` (4)**, where it
  used Spark's 3. It applies to every renderer the layer makes, including one
  rebuilt on a context change.
- New constants in `constants.ts`: `SPLAT_LOAD_CONCURRENCY = 3`,
  `SPLAT_LOD_FETCHERS = 4`.
- **A capture still loading past `SPLAT_KEEP_M` on a settled view is
  dropped**: its mesh is disposed when its load finishes, not added. With one
  load at a time this rarely mattered; with three, up to three captures from
  before a long move would otherwise appear and stay until the next settle.
- **No status after `dispose`**, even from a load that fails later.
- Order is by the view at the latest plan, which the wording now says, and
  Spark is imported once and retried after a failed import, which the spec
  now says (*Level of detail*).
- Not changed: the tiles planned (`planTiles`, the 2 km clip, one ring),
  `SPLAT_KEEP_M`, `SPLAT_MAX_CAPTURES`, the page pool, the budget, and
  invariant 3. A `moveend` with nothing new to load requests no frame, so the
  map still goes idle.
- Not done: planning during a move (`move`, throttled). The camera's path
  is not where it stops, so that would queue captures the view only passes
  over. Cancelling Spark's in-flight chunk fetches is also not done, since
  Spark has no API for it.
- In the browser, before and after, on the same pan (the mosaic in view,
  then about 1 km away): the time from `moveend` to the first new capture's
  header request, and to the view drawn at full detail, with the Network
  panel showing the header requests overlapping and up to 4 chunk files in
  flight. Recorded here when measured.

## Changes in revision 14

- **Spark moves from `2.3.1` to `2.4.0`**, still pinned exactly
  (`app/package.json`). Its peer stays `three >= 0.180.0`. infra's
  `build-lod` moves to tag `v2.4.0` with it (`infra/specs/build-lod.md`,
  revision 5), so the `.rad` writer and reader stay one version, and every
  tile's tree is rebuilt (`./scripts/build-lod.sh --all`).
- **What the layer relies on is unchanged in 2.4.0**, checked against the
  package: `SplatMesh({ url, paged: true, worldModifier })`, the
  `SparkRenderer` options the layer sets (`renderer`, `onDirty`, `enableLod`,
  `blurAmount`, `lodSplatCount`, `lodSplatScale`), `defaultSplatTarget()`
  (2.5 M on desktop), the page pool's default (256 pages on desktop, 128 on
  mobile, 96 on iOS) and `lodCleanupTimeoutMs` (3 s). `covSplats` still throws on a
  paged mesh, so the stretch stays a world modifier.
- **What 2.4.0 brings that the layer sees**, none of which changes this
  spec: fewer re-sorts when the LoD changes (less stutter while chunks
  stream); long thin splats drawn at the right width; errors from a pending
  sort after `SparkRenderer.dispose()` ignored (the layer disposes it on a
  context change); a crashed worker replaced instead of reused; a failed LoD
  tree no longer retried every frame; the LoD index textures freed on
  dispose. RAD chunks use `flate2`'s deflate (~20% faster to decode); the
  format is unchanged.
- Tests: none change. The layer's tests inject a fake Spark
  (`importSpark`), so the bump is verified by `npm test`, `npm run build`
  (types) and a look in the browser: tiles stream, sharpen and unload as
  before, and the panel's budget slider still applies.

## Changes in revision 13

- **`snapToGround`, a new setting, default `true`**, the panel's checkbox
  "Snap tiles to ground". Checked is revision 12's placement, unchanged.
  Unchecked lowers every capture by `SplatSource.sharedGroundZ` instead of
  its own `groundZ` (*The shared ground*).
- **`SplatSource` gains `sharedGroundZ`**; `SPLATS` sets it to 25.85, the
  median of the delivered tiles' `GROUNDZ`. Infra and the `splats` table do
  not change.
- **`placeCapture(splat, anchor, groundZ?)`** takes the height to lower by;
  omitted, it is the capture's own. The layer gains `setSnapToGround`,
  which the mount calls; the mount's members do not change.
- Tests: `frame.test.ts` (the shared ground, above); `mount.test.ts`
  (`update` calls `setSnapToGround` only when `snapToGround` changed, and
  the initial value reaches the layer; the layer re-places every loaded
  capture, and one loaded later, by z alone); `index.test.ts` (the default);
  `src/sources.test.ts` (`SPLATS.sharedGroundZ` is 25.85).
- **Why.** Revision 12 traded steps at tile edges for each tile's ground on
  the map's. Which is worse depends on what is looked at: a street crossing
  tiles shows the steps, a tree or a kerb against the map shows the offset.
  The checkbox lets the viewer choose, with today's look the default.
- Not done: a slider for the shared height, a shared height computed from
  the loaded tiles (it would move as tiles stream in), and a per-tile choice.

## Changes in revision 12

- **A capture is a tile of infra's mosaic** (`infra/specs/splat-mosaic.md`):
  every cleaned scan moved into one UTM frame, cut into 100 m tiles, and in
  each 1 m voxel the splats of the one scan judged best there
  (`infra/specs/voxel-quality.md`). Where scans overlapped, a surface was
  drawn once per scan, one through the other; it is now drawn once.
- **Placed by its georeference only.** `splats_placement` and the control-point
  fit are removed, with `control_points.csv`, `control-points.mjs` and
  `georef.mjs`: a tile has no control points, and the mosaic writes
  `georef.csv`. `rms_m` and `points` leave the `splats` table.
- **`File` is `.ply`**, in `data/3dgs/tiles/`, which the `files` service
  serves at `/3dgs/`. `build-lod.sh` builds each tile's tree from its
  `.ply`, so nothing is written as SPZ any more.
- **`SPLAT_MAX_CAPTURES` is 256**, up from 16, so every tile loads
  (*Which captures load*).
- **Each capture is drawn with its own ground on the map's ground.**
  `georef.csv` gains `GROUNDZ`, after `OFFSETZ`. A tile's z is the
  ellipsoidal height and its `OFFSETZ` 0 (`infra/specs/splat-mosaic.md`,
  *The ground*).
- **`ground_z` replaces `altitude_m`**, in the `splats` table, in Martin's
  properties and in `Splat` (`groundZ` for `altitudeM`). It is
  `GROUNDZ − OFFSETZ`, the ground's local z, and `double precision` where
  `altitude_m` was `real`, so a tile's `ground_z` is its ground's
  ellipsoidal height exactly as the mosaic wrote it (about 25 m). The app
  places the origin `groundZ × scale` metres below the map's ground, since
  the scale reaches z: local z = `groundZ` lands on it exactly. A property says where the ground is,
  not how far the origin is moved, because that is what a reader of the
  tiles wants to know.
- **The datum groups are removed**, with `splats_datum_gap_m`. The loader
  computes nothing across captures.
- **Why.** One height per group put only that group's median on the map's
  ground: at city scale the ground spans tens to hundreds of metres, and
  the delivered scans' own ground sat 1.4–1.7 m below the map's, because
  the datum was the antennas'. Grounding each tile on its own fits it to
  the trees and buildings, which stand on 0, at the cost of steps at tile
  edges where the ground changes.
- The layer's code changes only for the rename: `schema.ts` reads
  `ground_z` into `groundZ`, and `placeCapture` negates it. A capture's
  origin is now about 25 m below the map, which nothing depends on
  (residency measures distance in 2D, `mercatorDistance`). Otherwise a
  tile is read, placed and drawn as a header-placed scan was.
- Not done: grouping touching tiles under one ground, a smooth ground field
  subtracted per splat, and a DEM (the mosaic spec, *Why each tile has its
  own ground*).

## Changes in revision 11

- **A header-placed capture's `altitude_m` is `OFFSETZ − datum`**, not
  `OFFSETZ`. The captures are grouped by `OFFSETZ` (a new group where sorted
  neighbours differ by more than `splats_datum_gap_m`, default 5 m), and each
  group's datum is its median `OFFSETZ`, at every load. *The datum* says how.
- **Why.** Revision 10 drew every capture about 25 m above the map. The
  header's heights are what stitch the captures together, to RTK's accuracy,
  so they are kept relative to each other and shifted together. Only
  `OFFSETZ` is used: a capture's ground, its antenna height `H` and a nominal
  antenna height are all estimates, and none of them is assumed. So the
  origins, the antenna at each scan's first fix, land near the map's ground,
  and the captures' own ground 1.4–1.7 m below it.
- The load prints each capture's group, datum and `altitude_m`. The
  `splats` table and the app do not change.
- Not done:
  - Grouping by position (overlap or distance). It matches "shares a seam"
    better, but height alone was chosen. A smaller gap can split captures
    that overlap.
  - A fixed datum. A new capture can move its group.

## Changes in revision 10

- **A capture is placed from its PLY header by default.** `04_splats.sql`
  gains `splats_placement`: `header` (the default) places each capture from
  `georef.csv` alone, a copy of its scan's PLY georeference, and
  `control_points` is the fit as before. `load.sh` passes
  `SPLATS_PLACEMENT` through. *Placement* and *Georeference CSV → `splats`
  table* say how.
- **The height is the header's too.** `altitude_m` is `offsetz`, the origin's
  ellipsoidal height, not `mean(H − scale·Z)`. The map has no terrain, so each
  capture is drawn some 25 m above the map's ground. This is on purpose: the
  header's placement is shown as it is, nothing from the control points or the
  antenna height corrects it. The horizontal placement agrees with the
  control-point fit to its residual.
- New: `infra/scripts/georef.mjs` writes `infra/data/3dgs/georef.csv` from
  each scan's `point_cloud.ply` header (`infra/specs/georef.md`). The header
  reading moves out of `control-points.mjs` into `scripts/ply-header.mjs`,
  shared by both, with the same refusals.
- `splats.rms_m` and `splats.points` become nullable: NULL when placed by the
  header. Neither is published.
- The app does not change: it reads `lng`, `lat`, `heading_deg`, `scale` and
  `altitude_m` as before.
- Not done:
  - The geoid. `offsetz` is ellipsoidal; nothing subtracts `gnss.csv`'s
    `undulation`.
  - Removing the control-point fit, or its CSV. It stays, one variable away.
  - Placing a capture without a georeferenced PLY in `header` mode. It has no
    `georef.csv` row and is not loaded.

## Changes in revision 9

- **`control_points.csv` gains `ALT`, after `LON`.** It records the altitude
  of the capture file's origin: for a scan, its PLY header's `offsetz`. That
  number is what turns the file's z back into a GNSS altitude
  (`altitude = offsetz + z`). The CSV is the one place a capture's
  georeference is written down outside its PLY, and without `ALT` the vertical
  part was lost. The header becomes
  `SplatID,File,Point,X,Y,Z,LAT,LON,ALT,H,Note`, still matched exactly.
- The loader validates `ALT` (blank or a number, one value per capture) and
  does not use it. The fit, the `splats` table, the tiles and the app are
  unchanged.
- A file with the old header is refused by the loader, naming the expected
  header. `control-points.mjs` upgrades one when it writes
  (`infra/specs/control-points.md`, revision 9).
- The loader's fixtures gain the column (blank).
- Not done:
  - Storing `ALT` in `splats` or publishing it. Nothing reads it yet, and
    the map has no terrain to set it against.

## Changes in revision 8

- **A capture's origin is read from `lng`/`lat` properties, not from the
  tile's point.** Until now `splatOf` took `lngLat` from the MVT point. At z14
  with `extent: 4096`, that point is quantized to a grid of about 0.54 m, so
  each capture was drawn 0.12–0.37 m off its solved origin, in a different
  direction per capture. The values were measured by decoding Martin's tiles
  with the app's own `decodeMvt` and `splatOf` and comparing them with the
  table. Overlapping captures disagreed by up to about 0.5–0.7 m, while the
  3dgs-viewer, which reads `control_points.csv` directly, lined them up.
  Heading, scale and the per-axis metres were already exact: through the
  table's values, every control point lands within 1 mm of its RTK fix.
- `splats` gains `lng` and `lat`, `double precision` columns generated from
  `geom`. Martin publishes them as `float8`, and they join the published
  property names in `infra/CLAUDE.md`. The point geometry stays, to say which
  tiles hold a capture.
- Alternatives not taken:
  - A larger `extent` (2²⁰ gives about 2 mm). It only shrinks the error
    rather than removing it, and it couples the origin's accuracy to a tiling
    setting.
  - Fetching the capture's tiles at z20. That still leaves about 1 cm of
    quantization, and costs many more tiles.
- Not changed: `heading_deg` and `scale` stay `real`. Float32 rounding there
  moves a point 300 m out by under 0.2 mm.
- Files changed:
  - Code: `infra/sql/01_schema.sql`, `infra/martin.yaml`, `schema.ts`, with
    tests in `schema.test.ts` and `infra/test/run.sh`.
  - Docs: `infra/CLAUDE.md` (the property list and what the point is for)
    and a new top entry in `app/ai/DECISIONS.md`.
  - After it lands: re-run `infra/load.sh` and restart Martin so it reads the
    new columns.

## Changes in revision 7

- **The loader takes `.spz` only**, matched in lower case. It used to accept
  `.spz .ply .splat .ksplat .sog`, the formats Spark parses by name. But the
  layer draws only the LoD tree, and `build-lod.sh` reads only
  `source/<scan>.spz`. So any other row passed the row check and then always
  failed with "its LoD … is not in …", which names the wrong cause. The
  error is now "File '…' is not .spz". `process-splat.sh` already writes
  `.spz`, so no capture in use changes.
- `control-points.mjs` checks the three points it picks with the loader's
  measure of a line, the smallest singular value (`infra/specs/control-points.md`,
  revision 7). A generated file can no longer fail the loader's line check.

## Changes in revision 6

Drafted as `specs/ellipsoid-placement.md` and folded in here.

- **infra fits on WGS 84**, not on the map's sphere (*The solve*, step 1). For
  a georeferenced scan the residual drops from 0.13–0.22 m RMS (sphere) to
  millimetres. On the KZ0918 scans: scale 1.0001, heading 359.38°, RMS 0.000 m.
  `scale` and `heading_deg` keep their meaning.
- **The layer draws each axis with its own map-metres-per-true-metre**
  (`trueMetreAxes`). `placement` becomes `diag(east, north, 1) · similarity`.
  The sphere fit could only take the best uniform compromise, which left the
  capture 0.2–0.4 cm per metre wider east–west and 0.1–0.2 cm per metre
  narrower north–south than the map. Simulated over every RTK fix, the new fit
  is 0.000 m off at the median and 0.002 m at most.
- **The per-axis part is a Spark world modifier** (`stretch.ts`), since
  Spark's mesh transform keeps one scale. `covSplats` (option (a) of the
  draft) is ruled out: it throws on a paged mesh in Spark 2.3.1, before the
  draft's two-capture crash even comes into it.
- **Not measured in this change:** the modifier's per-frame cost with both
  captures loaded. The draft's budget was within 10% of the default mode
  (39 fps, 5.4 GB). The modifier adds three vector operations per splat to
  the generator Spark already runs, and no memory. Check it in the browser.
- infra's test fixtures for exact recovery (`ok.csv`, `old-frame.csv`) are
  regenerated on the ellipsoid. The T1 case tightens to 5 mm, 0.01°, 1e-4 of
  1/k, and an RMS under 5 mm.

## Changes in revision 5

Drafted as `specs/paged-lod.md` and folded in here. Its step-0 spike results
are under *Level of detail*.

- The layer draws each capture's **paged LoD tree** (a chunked `.rad`: a
  header and one `.radc` file per chunk, built offline by `infra/scripts/build-lod.sh`
  and served at `/3dgs-lod/`), not the `.spz` with a tree built in the browser.
  The spike measured a single-file `.rad` read by byte ranges. Chunked was
  chosen after it; the chunks hold the same data, fetched whole. `SplatSource` gains `lodFiles`; `schema.ts` gains
  `lodUrlOf`.
- `lodCleanupTimeoutMs` goes back to Spark's default, and the page pool is
  Spark's platform default. The draw budget is not capped.
- Captures no longer stay loaded for the life of the map: they are unloaded
  past `SPLAT_KEEP_M` (10 km) on a settled view, and at most
  `SPLAT_MAX_CAPTURES` (16) are held.
- infra: the splat load requires every capture's `<stem>-lod.rad`
  (`splats_lod_dir`).
- Paged LoD and evicting loaded captures leave *Out of scope*.

## Changes in revision 4

- The control points' frame is the file's own, and nothing else's: a scan's
  `poses.csv` is not in it. Revision 3 required each capture to be stored in
  its poses' frame; the KZ0918 PLYs are not (they are georeferenced, UTM 51N
  less the first fix), and their points, written from the poses, drew them
  turned 21.9° and 91.3°, 18 m and 166 m off (median).
- The KZ0918 description: georeferenced PLY, z up, not "y down, render wrong
  until redelivered".
- The layer, the loader and the CSV's columns do not change.

## Changes in revision 3

- One frame for a capture's file, its poses and its control points, z-up, as
  stored. The loader reads `X, Y, Z` as file coordinates (the measuring
  frame's `file x = −X, file y = Z, file z = Y` is gone), and `placement` is
  `rotateZ(−heading) · scale` again: revision 2's `UPRIGHT` is removed.
- The KZ0918 files as delivered are not in their poses' frame and render
  wrong until redelivered.
- A point measured by hand is read in the file's stored coordinates, not in a
  y-up viewer.

## Out of scope

- Splats as occluders for sunlight or AO, in the probe, or in the USD export.
- Cropping floaters in the layer (infra's `process-splat.sh` does it).
- A user setting for the page pool, the keep radius or the capture count.
- Spherical harmonics in the LoD.
- Per-capture visibility or opacity.
- Loading a capture from a URL the user types.
- Removing the splat mount from a live map (as for every mount).
