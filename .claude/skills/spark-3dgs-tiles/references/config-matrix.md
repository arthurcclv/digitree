# Config matrix

The numbers live in one place, `PRESETS` in `templates/spark-config.ts`: read the row for the
intake's platform × priority there, then adjust it with the rules below.

## Contents
- Status of the values
- Sizing rule
- Adjusting a row
- Every option, and what it costs
- Per-mesh options
- Measured reference

## Status of the values

Every row is a starting point to measure from (the console probe, SKILL.md step 5), not a
measured optimum for every scene. The one measured deployment is in *Measured reference* below.

## Sizing rule

```
drawLimit    = floor(poolPages × ROOT_SHARE)          // drawn meshes; ROOT_SHARE 0.5
detailPages  = poolPages − drawLimit                   // what is left for detail chunks
budgetChunks = lodSplatCount × lodSplatScale / 65,536  // the budget, in whole chunks
```

`detailPages` must be well above `budgetChunks`: a view touches only part of each chunk, so it
needs several times more pages than whole chunks of budget. A budget the pool cannot serve only
makes the view coarser; it never draws more.

**Pool pages and `lodSplatScale` move together.** Raising one alone barely helps.

Pool memory = pages × 1 MB (16 B per splat) or 2 MB (32 B, `pagedExtSplats: true`), once on GPU
**and** once on CPU, allocated at start.

## Adjusting a row

- **`pagedExtSplats`.** These captures are 100 m tiles centred on their own origin, so float16
  centres step ~3 cm at the tile edge. Turning it on (float32 centres) and halving the pages
  keeps the same 256 MB. Choose `false` only for memory, and check close-up views for
  stripes.
- **`lodCleanupTimeoutMs` ≥ 3000** in every row: a capture that just left the drawn set keeps its
  pages until reused, so turning back shows it sharp at once. Lower it only to free worker LoD
  trees sooner on a memory-starved device, and expect returning meshes to re-stream.
- **Several platforms:** pick the row at runtime with `detectPlatform` in the template, which uses
  Spark's own `isIos()`, `isAndroid()`, `isOculus()`, `isVisionPro()`, `isMobile()`.
- **Whole-mosaic overview:** raise the pool until `pages × ROOT_SHARE` ≥ tiles in view, or accept
  a coarser overview.
- **`ROOT_SHARE`** stays 0.5 unless the drawn set is the measured problem (step 3 tunes it).

## Every option, and what it costs

| Option (`SparkRenderer`) | Default (2.4.0) | Raises quality by | Cost |
|---|---|---|---|
| `enableLod` | — | Must be `true` for paged meshes | — |
| `maxPagedSplats` | 256 / 128 / 96 pages (desktop / other mobile / iOS) | More resident chunks | Memory above, allocated at start |
| `lodSplatScale` | 1 | 2–4 | More splats drawn and sorted per frame (fill rate), slower LoD and sort updates, needs more pages |
| `lodSplatCount` | Quest 500 K, Vision Pro 750 K, Android 1 M, iOS 1.5 M, else 2.5 M | Leave unset; scale with `lodSplatScale` | A fixed number stops per-platform defaults |
| `lodRenderScale` | 1.0 | 0.5–1 spends budget on sub-pixel splats (usually waste) | 1.5–5 saves budget with little visible loss. **Only with `PerspectiveCamera` / `OrthographicCamera`** |
| `pagedExtSplats` | false | float32 centres, 32 B per splat | Twice the memory and bandwidth; half the pages per byte |
| `numLodFetchers` | 3 | 4 | More HTTP connections (HTTP/1.1: 6 per origin, shared with tile and header requests). > 4 gains nothing |
| `lodCleanupTimeoutMs` | 3000 | Longer: hidden meshes return sharp, fewer refetches at the drawn-set edge | Shorter: frees worker LoD trees and index textures sooner, but returning meshes re-stream from the root. **Does not make on-screen splats sharpen faster** |
| `coneFov0` / `coneFov` / `coneFoveate` / `behindFoveate` | 90° / 120° / 0.4 / 0.2 | Higher `coneFoveate` = sharper edges; lower values push budget to the centre | Coarser periphery; a fast turn shows coarse splats briefly |
| `blurAmount` | 0.3 | 0.3 for anti-aliased training (these captures); 0 only for non-AA training | 0 on AA captures: aliasing, flicker |
| `lodInflate` | false | Keep false | true: softer, blurrier |
| `sortRadial` | true | — | — |

## Per-mesh options (`SplatMesh`)

| Option | Use |
|---|---|
| `paged: true` | Stream chunked RAD |
| `lodScale` | Per-object detail multiplier: 2 = twice the detail, 0.5 = coarser |
| `coneFov0`, `coneFoveate`, ... | Override the renderer's foveation for this mesh |
| `worldModifier` | Per-axis stretch on a Web Mercator map (MapLibre integration, step 3) |
| `covSplats: true` | **Not** with `paged: true` in 2.4.0 (`CovSplats requires ExtSplats`) |

## Measured reference

Measured on a MapLibre integration built from this skill: two KZ0918 captures, 31.6 M splats,
Apple M4, headless Chromium on Metal, 2026-10-23.

| Setup | fps orbiting | Browser memory (2-min soak) |
|---|---|---|
| Spark alone, paged, 128 pages | 39 | 2.0–2.1 GB, flat |
| Spark alone, paged, 256 pages (16 B; same memory as 128 pages at 32 B) | — | 2.4 GB, flat |
| The full map with every layer, splats on | — | 4.9–5.1 GB, flat (1.85 GB splats off) |

While the camera keeps moving, about 19 chunks a second are refetched with 128 pages and 11 with
256 (~1.1 MB each). A still view settles within 5 s.

Unverified, from an earlier study not kept in this repo: one close-up view, edge energy (higher =
sharper), devicePixelRatio 1, single scene. An order of magnitude, not a promise.

| Pages × scale | Edge energy |
|---|---|
| 128 × 1 | 972 |
| 128 × 4 | 1149 |
| 256 × 1 | 1097 |
| 256 × 2 | 1736 |
| 1024 × 4 | 2358 |

Retina: `setPixelRatio(devicePixelRatio)` grows the drawing buffer, so the same budget needs more
pages. On a map MapLibre already sizes the canvas to the device pixel ratio; the renderer follows
it (integration-maplibre.md, step 6). The same rule about pages applies.
