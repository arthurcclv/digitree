# WORKFLOWS — how work gets done

## Commands

```bash
npm install
npm run dev       # vite, http://localhost:5173
npm run build     # tsc -b && vite build  →  dist/
npm run preview   # serve dist/
npm test          # vitest run
npm run test:watch
```

`npm run build` and `npm test` are the automated gates; there is no linter and
no CI. The build is a real gate — `tsc -b` runs under `strict` with
`noUnusedLocals`/`noUnusedParameters`, so dead code fails it — and `tsc -b`
covers the test files too, since `tsconfig.json` includes all of `src`.

`npm test` covers what can be tested without a map: the species → form table,
the geometry builders and canopy hulls, and the sunlight layer's pure parts —
sun, frame, state gate, tile planning and coverage, the tile store (on a fake
`fetch`), α table, GeoTIFF writer and record — the local-time helpers in
`src/lib/place`, the
derived-layer DAG, and the temperature layer's formula, shader expression,
ramp, classes and state. It cannot
cover a GL context, a MapLibre source or the
paint bridge, so it does not replace the browser check below.

The Spark tile skill in `.claude/skills/spark-3dgs-tiles/` tests itself:
`../.claude/skills/spark-3dgs-tiles/scripts/test.sh` runs its templates'
tests and type check against its own pinned packages (installed on first
run; pass `.` to use this `node_modules` instead). Run it after changing the
skill. The skill leads the splat layer (`DECISIONS.md`).

**Always run `npm run build` before calling a change done**, especially any
change touching the worker settings or the tree layer: those fail at runtime, not
at compile time, and dev and production fail for *different* reasons (see
`DECISIONS.md`).

## Deploying

The app is deployed as `dist/`, conventionally behind `vite preview`; any
static server works, because there is no proxy. The browser fetches Martin and
infra's `files` itself, cross-origin, at the build-time origins
`VITE_TILES_URL` (default `http://localhost:3000`) and `VITE_FILES_URL`
(default `http://localhost:3080`) (`src/lib/tiles/specs/origins.md`). They are
baked in at build time, so they must be the addresses **the browser** reaches,
and changing one means rebuilding. The defaults work only for a browser on the
infra host; for any other, infra must be published with `PUBLISH_ADDR`
(`infra/README.md`, *Serving other machines*) and the app built with its
address:

```bash
VITE_TILES_URL=http://192.168.81.32:3001 VITE_FILES_URL=http://192.168.81.32:3080 npm run build
npm run preview -- --host
curl -sI -H 'Origin: http://<host>:4173' http://192.168.81.32:3001/trees/15/27448/14028 \
  | grep -iE 'content-type|access-control-allow-origin'
```

The last line must show `application/x-protobuf` and an
`access-control-allow-origin`. `text/html` means something other than Martin
answered, and the map shows `Unimplemented type: 4` (an HTML `<` parsed as a
protobuf header). A malformed origin stops `vite` from starting or building
at all.

For the splat files, check that
`curl -sI -H 'Origin: http://<host>:4173' http://192.168.81.32:3080/3dgs-lod/<scan>-lod.rad`
answers `200` with `access-control-allow-origin: *`, and so does a chunk,
`…/3dgs-lod/<scan>-lod-0.radc`. Spark reads the header by byte range, so also
check that
`curl -s -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-15' http://192.168.81.32:3080/3dgs-lod/<scan>-lod.rad`
answers `206`. With a certificate on `files`, `VITE_FILES_URL` may be
`https://<host>:3443` for HTTP/2. An app served over HTTPS cannot reach
Martin, which is plain HTTP only.

## The loop for a behaviour change

The spec is the gate, not the paperwork afterwards.

1. **Read the spec** for the layer you are touching —
   `src/layers/<name>/specs/spec.md`. Engine and app changes still need the specs
   of the layers they affect; `useMapEngine`'s style-load cycle is constrained by
   all three.
2. **Edit the spec first** to describe the new behaviour, and **present it for
   approval before writing implementation code.** Do not code ahead of an
   approved spec change.
3. Implement.
4. **Add a test.** New functionality and bug fixes need one; manual verification
   alone is not enough. `npm test` runs `vitest`; tests live beside the code as
   `*.test.ts` inside the layer folder. If the behaviour genuinely cannot be
   reached without a map, say so in the change rather than skipping the step.
5. **Update the `ai/` docs in the same change** if the change alters module
   structure (`ARCHITECTURE.md`), adds or reverses a technical decision
   (`DECISIONS.md`, newest at top), introduces a coding convention
   (`CONVENTIONS.md`), changes a dependency (`STACK.md`), or changes a
   colour/type/spacing/component rule (`VISUAL_DESIGN.md`).
6. `npm test`, `npm run build`, then check it in the browser.

A diff that changes behaviour without a corresponding approved spec update is
incomplete. So is one that silently invalidates an `ai/` doc.

## Adding a layer

1. `src/layers/<name>/specs/spec.md` — written and approved **before** the
   implementation lands. It must describe the layer's contract with GeoLibre, its
   settings, and its invariants. Copy the shape of an existing spec: Purpose,
   Identity, Source, Settings, then Invariants.
2. `src/layers/<name>/index.ts` — the only entry point. Export a
   `<Name>Settings` interface and a `DEFAULT_<NAME>_SETTINGS`. The function
   that turns settings into a `GeoLibreLayer` record goes in `records.ts`,
   re-exported here. A layer that reads a dataset takes its descriptor as an
   argument.
3. For a record-only layer (like `buildings`), add the record to the
   `sync([...])` array in `useMapEngine.applyLayers`. Later entries end up
   higher in the stack. A layer with a custom half is mounted instead; see
   below.
4. Add state and a `Panel` in `App.tsx`. Panels are numbered (`index="05"`) and
   staggered (`delay`); keep the sequence contiguous.
5. Update `ARCHITECTURE.md`'s module inventory and the layout in `CLAUDE.md`.
   Check the new layer against the *Portability rules* in `CLAUDE.md`.

If the new thing renders itself rather than being rendered by GeoLibre, follow
the tree and keep it portable (`src/lib/mount/specs/spec.md`). The record goes
in `records.ts`, with external-native metadata. `mount.ts` exports
`mount<Name>(ctx, [sources,] settings, hooks)`: `nativeLayer` handles the paint bridge
and the re-add after `style.load`, `update` pushes the concepts GeoLibre
lacks, and a derived layer adds its DAG node there. Step 3 then becomes
mounting it in `useMapEngine` (after anything it derives from), calling its
`update` in the settings effect, and spreading its `prepareSync()` into the
`sync([...])` array. Nothing layer-specific goes in the host.

Its class extends `ThreeLayer` (`src/lib/three/specs/spec.md`). It never makes
its own renderer, and it wraps its drawing in `pass`. It declares a
`prerender` only if it has offscreen work, and it implements `viewSettled`
only if it replans when the view moves. It implements `viewMoved` (every
`moveend`, before the map's sources have loaded) only for work that must not
wait for them, as the splat layer's plan.

If the layer reads a dataset, it takes a descriptor and never names an
endpoint (`src/lib/tiles/specs/spec.md`). The descriptor type and the schema
go in the dataset owner's `schema.ts`, and the values go in `src/sources.ts`.
A self-fetching layer builds its `TileStore` from `treeTiles` or
`buildingTiles`, and `structure.test.ts` fails if an endpoint lands in the
layer.

## Debugging

**The map is a black rectangle and the console is clean.** Almost always the
worker. Check the Network tab for a 404 on `maplibre-gl-worker`, and check that
the three settings from `DECISIONS.md` are intact. If the tree specifically is
missing, suspect the projection matrix — the wrong matrix puts the mesh outside
the frustum with no error at all.

**A control does nothing.** Confirm the settings object actually changed
identity (the `patch` helpers spread, so it should), then confirm
`styleReadyRef` is true — nothing syncs before `style.load`.

**Something breaks only after a basemap swap.** `setStyle()` wipes everything.
Whatever it is has to be re-established in `onStyleLoad`, not once at startup.

**A layer sits at the wrong height in the stack.** `createLayerSync` appends to
the top; order within the `sync([...])` array is the only other lever, plus
`anchorUnderLabels` afterwards.

**Some tiles did not load: `Unimplemented type: 4`.** `VITE_TILES_URL` names a
server that is not Martin, which sent an HTML page back. See *Deploying*.

**No trees or splats, and CORS or connection errors in the console.** The
browser cannot reach `VITE_TILES_URL` or `VITE_FILES_URL`: infra is down,
published on `127.0.0.1` only, or the app was built with `localhost` and is
opened from another machine. See *Deploying*.

In dev the map is exposed as `window.__map` for console poking. It is gated on
`import.meta.env.DEV`; do not depend on it in app code.

## Checking the trees

Pan to a dense part of Da'an — around 25.0431° N, 121.5374° E, which the
status bar confirms — and get above z16 (z17.4 at a steep pitch works well),
where the meshes start. Then:

- **Occlusion.** Toggle Extrusion off and on at a low bearing. The trees should
  be substantially hidden by buildings when they are on; if they always draw in
  front, the layer has lost `renderingMode: "3d"` and its share of MapLibre's
  depth buffer.
- **Both mesh sources.** Switch *Mesh source* between Generated and Modelled.
  The trees must change shape and nothing else — same count, same positions,
  same heights. A tree that moves or resizes means the model's `baseHeightM` is
  being declared somewhere instead of measured.
- **The models actually arrived.** With Modelled selected the panel shows
  `Modelled forms 8/8`. Anything less means a `.glb` 404ed and those forms are
  still drawing generated — which is the designed degradation, not a crash, so
  nothing in the console will tell you.
- **Level of detail.** Descend to z20 and the closest trees should gain
  detail while the distance does not change shape, jump height, or shift. Most
  trees draw level 1 at any zoom — at pitch 70 most of the visible ground is
  beyond 300 m — which is the design, not a bug. `MODEL_LODS` in `models.ts` is
  the ladder: each row is a rung, and adding one is a row there plus a row in
  `LEVELS` in the prep script.
- **Rotation.** Trees on one street must face different ways, and must face the
  *same* ways after a reload and after a source switch. A street that fans
  gradually rather than scattering means the `tree_id` hash has lost its
  finalizer and is leaking the ids' sequence — see `placement.ts`.
- **Opacity reaches them.** Pull Opacity down with Modelled selected. A model's
  own materials fade only if they made it into the layer's material registry;
  a part left opaque while the rest of the canopy fades is a registry bug.

## Checking the direct-sun overlay

Turn on **Direct sun → Overlay** at z12 or above. The first view at z12
fetches most of the city (about 80 tiles per source), so expect a few seconds
before *Tiles* stops showing "loading". The pure parts are tested; these are
the parts only a GPU can show:

- **Shadows fall away from the sun.** At 10:00 they point west, at 15:00 east.
- **The whole view is covered.** Once *Tiles* shows no "loading", every piece of
  ground in view is coloured, at any pitch and down to a 5° sun, out to ±8 km.
  Hatching now means a tile failed or is still loading, never "near the edge".
  Ground that stays uncoloured with nothing loading means the fetch plan missed
  it. The classic cause is a canvas corner above the horizon, where
  `unproject` returns a mirrored point behind the camera.
- **Probe values multiply.** Click a lone street tree's shadow: `0.500` with the
  placeholder α. Where two crowns overlap: `0.250`. Open pavement: `1.000`.
  Anything else under a lone crown means a crown is being counted more or less
  than once per ray.
- **Display controls change nothing.** Probe a point, then hide the buildings
  and the trees, change the kind filter and both exaggerations, and probe
  again: the number must not move. The overlay fetches its own tiles, so a
  change means it has started reading display state.
- **Export.** The GeoTIFF opens in QGIS or `gdalinfo` as EPSG:3857 with NoData
  `-1` and the sun time in its metadata.

A browser harness for all of this (Playwright, reading `window.__map`) is easy to
rebuild: the layer is reachable as
`__map.getLayer("threejs-sunlight-native").implementation`, whose `probe()` and
`status()` are the same calls the panel makes.

## Checking the PET overlay

Turn on **Felt temperature (PET) → Overlay** with **Direct sun → Overlay off**.
The pure parts are tested; these need a GPU:

- **It draws on its own.** With Direct sun hidden, PET still reaches ready and
  colours the ground. A PET that stays on "computing…" means the sunlight layer
  is not getting its `prerender`: its record went hidden while demanded.
- **It follows the sun.** Move the sun time: the PET map changes with the
  shadows.
- **Probe agrees with LPI.** Turn Direct sun on too and click a few points. Each
  PET reading equals the formula applied to the same point's direct-sun value
  (at the defaults, `0.000` → 36.0 °C and `1.000` → 42.1 °C).
- **Parameters are cheap.** Moving `G0`, `Ta` or `V` recolours at once. The
  *Shade → sun* range moves; the direct-sun tiles and occluder counts do not.
- **Export.** The PET GeoTIFF has NoData `-9999`, `g0_w_m2`/`ta_c`/`v_m_s` in its
  metadata, and every value is `petOf` of the direct-sun export's value at the
  same cell.

The layer is reachable as
`__map.getLayer("threejs-temperature-native").implementation`.

## Checking ambient occlusion

At z16–17 over dense blocks (Xinyi, Ximending), toggle **Buildings → Ambient
occlusion** and compare:
- **Where it darkens.** The ground along each wall's foot, inner corners, and
  narrow gaps get darker. An open roof and open pavement are unchanged. Diffing
  two screenshots makes a subtle result obvious.
- **What it never darkens.** Tree meshes, tree circles and the direct-sun
  overlay are not darkened. None of them should appear in the diff.
- **No seams, no halos.** Look for a stripe along a tile edge, which means a
  duplicated building darkened twice. Look for a dark rim around a tall
  building against the ground behind it, which means the range check has gone.
- **Controls.** Height exaggeration and min height move the shading with the
  buildings. Below z14, the panel reads "zoom in to z14" and the frame is
  identical to AO off.

The layer is reachable as
`__map.getLayer("threejs-ambient-occlusion-native").implementation`. Its
`state` and `buildings` fields say whether it is drawing.

## Checking the Gaussian splats

The captures are the 100 m tiles of infra's mosaic, each placed from its row
of `infra/data/3dgs/georef.csv`, which `node scripts/splat-mosaic.mjs`
writes (`infra/README.md`). `infra/data/3dgs/original/` decides which scans
are served: after adding, replacing or deleting a scan's folder there, run
`./scripts/build-3dgs-tiles.sh --load`, which cleans only the new and
changed scans, rebuilds only the tiles and trees the change reaches, and
says what it rebuilt. `./load.sh` prints each tile's placement and rejects a bad row,
so start there if a tile is missing; `infra/data/3dgs/tiles/mosaic.json` says
which scan won how many voxels of each tile. Then, at z15+ over
a capture, turn on **Gaussian splats → Captures** and check:
- **Placement.** The mosaic's buildings and kerbs sit on the OSM extrusions
  and the basemap's roads, and its ground on the map's, where the trees
  stand.
- **Seams.** Neighbouring tiles meet with no gap at their shared edge,
  every 100 m on the UTM grid. With **Snap tiles to ground** on (the
  default), each tile is grounded on its own, so where
  their grounds differ the edge shows that step; `mosaic.json`'s
  `ground_steps` lists them, and the run prints the largest. A tile that
  sits visibly sunk, its roads under the map, is one whose ground was
  hidden (a roof or canopy over most of it): its `ground` in `mosaic.json`
  shows a peak well above the ground bin. Uncheck it and the steps go:
  every tile is lowered by `SPLATS.sharedGroundZ` (25.85 m), so the edges
  meet flush, and each tile's ground sits up to ~0.8 m off the map's
  instead (`specs/spec.md`, *The shared ground*).
  *Measured on the 22 delivered scans, 2026-10-30:* 23 tiles kept and 11
  fringe tiles of 3–517 splats dropped (1,332 splats). Grounds 25.07–26.26 m
  (ellipsoidal); steps between neighbours up to 0.895 m
  (`32651-352700-2770200 | 32651-352700-2770300`), six pairs over 0.5 m,
  none over the 1 m gate. Against antenna heights (`offsetz` less
  1.4–1.7 m, in the tile of each scan's first fix), 12 of 22 scans are
  more than 0.5 m off; scans in one tile differ in `offsetz` by up to
  1.3 m and share one ground, so their antennas are not all at one height.
  Recorded only, not a gate (`infra/specs/splat-mosaic.md`, *The ground*). Within a tile, a surface stitched from
  two scans can show a small step where neighbouring 1 m voxels were won by
  different scans; its size is those scans' misalignment (`infra/specs/splat-mosaic.md`,
  *Open items*). Where scans used to overlap, a wall or kerb should appear
  once, not doubled. Where a merged scan reaches, no drone or ground splat
  shows at any height in that metre of ground: a drone roof beside a merged
  scan stops at the merged scan's footprint, and `mosaic.json`'s
  `excluded_voxels` counts what was dropped (*Scan types* in that spec).
- **Shape at every angle.** Splats keep their shape at high pitch and any
  bearing, with the panel open (padding moves the principal point). Stretched
  or exploding splats mean `decomposeCamera` was bypassed.
- **Depth.** An extrusion in front of a capture hides it. Splats in front of an
  extrusion draw over it.
- **Idle.** With the camera still, the map stops drawing: sunlight and AO
  still recompute after a pan. A map that never goes idle means something
  besides `onDirty` is asking for repaints.
- **Lazy.** With the layer off, the network panel shows no `/splats/` tile,
  no `/3dgs-lod/` and no `spark.module` request.
- **LoD.** A capture draws coarse at once and sharpens within a few seconds
  as its pages arrive: the network panel shows its header read by range
  (`206`), then `.radc` chunks fetched one by one (`200`), never a tile's
  `.ply`. A tile that never draws but is in
  the `splats` table has no `.rad` (`infra/scripts/build-lod.sh`), which `./load.sh`
  should have refused.
- **Quality settings.** With the camera still, uncheck **Radial sort** and
  move **Edge detail** to 1: each changes the image within a frame or two
  (the screen's edges sharpen at 1), and the map goes idle again afterwards.
  If nothing changes until the camera moves, Spark no longer re-sorts on
  `sortedCenter` or re-LoDs on `lodDirty` (`DECISIONS.md`, 2026-11-17).
- **Bounded.** Panning over the mosaic for a minute or two, the tab's memory
  stays flat (before the mosaic, about 5 GB with both KZ0918 captures, against
  1.85 GB with the splats off; Apple M4, 2026-10-23, at 16 B per splat, before
  splat spec revision 16's float32 pool; not yet re-measured). Every tile loads (the
  panel's loaded count reaches the tile count, at most 64), and a still view
  sharpens within a few seconds; if it stays coarse, the page pool is short
  (splat spec, *Open items*). Pan more than 10 km away and settle, and the
  panel's loaded count drops to 0.

The layer is reachable as `__map.getLayer("threejs-splat-native").implementation`.

## Checking the USD export

The writers, the frame, the packages' contents and the host's composition are
tested. What needs a browser: the PNG encoding, the basemap capture, model
loading and the GL read of the near grid. Turn on Direct sun and PET, pick
**Modelled** trees, wait for the direct-sun readout to show no pending tiles,
then **Export USD**:

- **Every package is valid.** Unzip, then `usdchecker <file>.usdz` for each
  package and `usdchecker scene.usda`. macOS ships `usdchecker`, `usdcat` and
  `usdrecord` in `/usr/bin`. `--arkit` fails by design, on Z-up and
  `PointInstancer`.
- **The rasters hold values.** Each `.tif` is the same file its GeoTIFF button
  writes: PET spans the panel's *Shade → sun* range, and NoData is roofs. An
  export made while tiles are still pending is mostly NoData, like the
  GeoTIFF export at that moment.
- **The light.** `light.usdz` holds one `DomeLight` at intensity 1000, and
  its customLayerData azimuth and elevation equal the Direct sun readout. It
  is there at night too. Check its effect in a real renderer (Omniverse,
  Houdini, Blender): `usdrecord`'s Storm ignores it and falls back to its own
  light, so renders at intensity 0 and 1000 are identical.
- **Both ends of the side.** The overlay quads and GeoTIFFs cover the whole
  square: 1,000² at 0.5 m cells for 0.5 km, 4,096² (about 2.44 m) for 10 km,
  with values in every quadrant. Both GeoTIFFs have identical NoData cells,
  because PET maps the same export pass. A 10 km export takes about 50 s
  here.
- **The basemap capture cleans up.** After an export, and after one that
  failed, the page holds no hidden map container (`document.body` has no
  off-screen `div` left). A style that never settles rejects with *basemap:
  the basemap did not finish loading* after 60 s.
- **It lines up.** Add a camera in a layer that sublayers `scene.usda` and
  `usdrecord` it. Buildings stand in the overlays' roof holes, and trees sit on
  the tree-lined streets. Give the camera a near clip of a few hundred metres
  at city distances: with 1 m, Storm bands the overlays (depth precision, not
  the export).

## Preparing tree models

The `.glb` files under `public/models/trees/` are not the files that were
downloaded — they are texture-downscaled, WebP-re-encoded copies, about a tenth
the size. To add or re-prepare one:

```bash
python3 tools/prepare-tree-models.py <dir-of-original-glb-files>
```

It writes **one file per rung of the detail ladder** — `<name>.glb` at level 0
and `<name>.L1.glb` above it — regenerates `CREDITS.md` from each file's
`asset.extras`, and **refuses** anything not under a CC-BY licence, since
`public/` is downloadable by definition. `npm test` asserts the same things from
the other end, so a model that slips in, or a rung that failed to decimate,
fails the suite.

It needs `@gltf-transform/cli`, so run `npm install` in `app/` first.

The models are committed through **Git LFS** (`.gitattributes` at the repo
root). A clone made without LFS installed gets pointer files: the models 404,
the panel reports fewer than 8 modelled forms, and the generated source carries
on unaffected. Run `git lfs install && git lfs pull` to fix it.

## Git

Branch off `main`. Commit or push only when asked. Commits end with the
attribution line the session's instructions specify.
