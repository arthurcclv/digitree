---
name: spark-3dgs-tiles
description: Integrates tiled 3D Gaussian splat captures served by a tile server (Martin MVT index + a file server holding Spark chunked-LoD .rad/.radc files) into a three.js or MapLibre client with Spark's SparkRenderer, and tunes it for image quality or memory. Use when wiring SparkRenderer / SplatMesh `paged: true` to a 3DGS tile server, choosing maxPagedSplats / lodSplatScale / lodCleanupTimeoutMs / foveation, deciding which splat tiles load and draw first, auditing or fixing an existing Spark paged-splat integration, or debugging blurry, slow or off-screen-heavy paged splat streaming.
---

# Spark 3DGS tiles

Facts here were checked against `@sparkjsdev/spark@2.4.0` (`dist/spark.module.js`, marked
**[impl]**) and the Spark source at `9e7ecaf` (`rust/spark-rs/src/lod_tree.rs`, marked **[src]**).
On another Spark version, re-check every marked claim before relying on it.

## Workflow

### 0. Mode: a new integration, or fixing an existing one?

Decide this before anything else, from two kinds of evidence:

- **The request.** Names existing files or a repo, describes a symptom (blurry, slow, off-screen
  tiles first, floating tiles), or asks to fix / tune / explain → **fix**. Asks to wire up, build
  or add a new page → **new**.
- **The code.** Grep the working directory for `@sparkjsdev/spark`, `SparkRenderer` and
  `paged: true`. A hit means an implementation exists.

When both agree, state the mode and the evidence in one line (for example "`src/x.ts:42`
already builds a `SparkRenderer`: fix mode") and go on. When they conflict or say nothing, ask
one AskUserQuestion (new integration / fix the existing one), listing any implementation found.

- **New** → the checklist below, steps 1–5.
- **Fix** → [Fix mode](#fix-mode).

### New integration

Copy this checklist and work through it in order:

```
- [ ] 1. Intake: platform, priority, integration, tile server, view habits
- [ ] 2. Config: derive the settings table from config-matrix.md
- [ ] 3. Load order: residency (what loads, what draws) from load-order.md
- [ ] 4. Implement from templates/ + the integration reference
- [ ] 5. Verify: scripts/check-server.sh, then the console probe in diagnostics.md
```

### 1. Intake

Ask with AskUserQuestion (max 4 per call; two calls are fine). Never assume a value.

1. **Platform**: desktop / Android / iOS / WebXR headset (Quest, Vision Pro) / several (detect at runtime).
2. **Priority**: image quality / memory / balanced.
3. **Integration**: standalone three.js page / MapLibre (or GeoLibre) custom layer / other three.js host.
4. **Tile server** (ask for the host; the reference deployment's ports are 3001 for Martin and
   3080, or 3443 with HTTPS, for files: offer them as examples, never as a silent default):
   - Martin base URL; MVT source + layer name (example `splats`) and index zoom (example 14)
   - File server base URL and LoD path pattern (example `/3dgs-lod/<stem>-lod.rad`)
   - Is the frontend served over HTTPS? (then files over its HTTPS listener, Martin via a proxy)
5. **View habits**: typical captures on screen at once; does the user need a whole-mosaic overview;
   does the camera turn fast (WebXR, drag-rotate)?

Then run `scripts/check-server.sh <martin> <files> <z/x/y> <stem>` before writing code. A
failing check is a server problem; fix it first (tile-server-contract.md, *Server checks*).

### 2. Config

Read [references/config-matrix.md](references/config-matrix.md) and the `PRESETS` row in
`templates/spark-config.ts`. Output a table of every SparkRenderer option you set, its value, a
one-line reason tied to the intake answers. Pool pages and `lodSplatScale` move together; raising only one does almost nothing.

### 3. Load order

Read [references/load-order.md](references/load-order.md). Spark culls no mesh **[impl]**: the
app decides what is `visible`, and that decides where bandwidth goes. Load order and the drawn
set rank by distance from the view centre only; off-screen spending is cut with foveation.

### 4. Implement

- Standalone page: [references/integration-standalone.md](references/integration-standalone.md)
- MapLibre custom layer: [references/integration-maplibre.md](references/integration-maplibre.md)
- Start from `templates/spark-config.ts`, `templates/residency.ts`, `templates/splat-tiles.ts`
  (and `templates/maplibre-frame.ts` on a map). Replace every `TODO(intake)` with an intake
  answer. Ship each template's `.test.ts` with it.

Non-negotiable rules:

- Pin `@sparkjsdev/spark` to the version the `.rad` files were built with (2.4.0 here).
- `new THREE.WebGLRenderer({ antialias: false })`: MSAA more than halves Spark's frame rate.
- On a map (shared GL context): keep the renderer at the canvas's size with
  `fitRendererToCanvas` (integration-maplibre.md, step 6).
- Hand Spark a `THREE.PerspectiveCamera`. With any other camera class the pixel limit is 0 and
  `lodRenderScale` does nothing **[impl]**. Overriding its matrices is fine; never call
  `updateProjectionMatrix()` after overriding.
- Place by the feature's `lng`/`lat` properties, never the quantized point geometry. Lower by
  `ground_z × scale`, rotate by `-heading_deg`, scale by `scale`.
- Dedupe features by tile id: a feature arrives once per MVT tile whose buffer covers it.
- `mesh.dispose()` every capture you unload.

### 5. Verify

Use [references/diagnostics.md](references/diagnostics.md): the console probe, the symptom
table, and what each number means. Report the probe's numbers to the user, not impressions.

After changing this skill itself, run `scripts/test.sh`. It installs the pinned test packages
(`scripts/test/package.json`) into `scripts/test/node_modules` on first run; pass a
`node-project-dir` that already has them to skip the install.

## Fix mode

For an existing implementation. Copy this checklist and work through it in order:

```
- [ ] F1. Locate: read the implementation (and its spec, if any)
- [ ] F2. Measure: scripts/check-server.sh, then the console probe; record the before numbers
- [ ] F3. Audit against the rules, config-matrix.md and load-order.md; cite file:line
- [ ] F4. Fix: present findings and the proposed change first; then minimal edits
- [ ] F5. Verify: the same probe again; report before and after
```

- **F1.** Read values the code already holds (current SparkRenderer options, integration type,
  server URLs) instead of asking. Ask, with AskUserQuestion, only what the code cannot tell: the
  symptom, platform, priority, view habits. Intake's "never assume" still applies to those.
- **F2.** As in step 5: [references/diagnostics.md](references/diagnostics.md). A failing server
  check is fixed first, before the client.
- **F3.** Check the code against the *Non-negotiable rules* above,
  [references/config-matrix.md](references/config-matrix.md) and
  [references/load-order.md](references/load-order.md). List each deviation with its
  `file:line` and evidence, and match the measured symptoms to the diagnostics table.
- **F4.** Show the findings and the proposed change to the user before editing. Then change the
  existing code minimally, in its own conventions; `templates/` are a reference, never a
  wholesale replacement. Where the host repo has its own rules (spec first, tests, docs), they
  govern how the change is made.
- **F5.** Re-run the probe at the same three moments and report before/after numbers, not
  impressions.

## Background

- How Spark's LoD, page pool and RAD encoding work: [references/spark-lod-mechanics.md](references/spark-lod-mechanics.md)
- Server endpoints, feature properties, splat frame, CORS, proxy: [references/tile-server-contract.md](references/tile-server-contract.md)
