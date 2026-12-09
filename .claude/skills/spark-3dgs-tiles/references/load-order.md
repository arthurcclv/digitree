# Load order and residency: what loads, what draws

A mosaic is many adjacent, non-overlapping captures (100 m tiles here), each its own paged
`SplatMesh`. This file is the whole lifecycle: which captures load, in what order, which loaded
ones are drawn, and when they unload. `templates/residency.ts` implements it.

## Contents
- What Spark does by itself
- Loaded is not drawn
- The four layers
- Layer A: the queue
- Layer B: load order
- Layer C: drawn set
- Layer D: inside Spark
- Measuring it

## What Spark does by itself

Spark 2.4.0 has no frustum culling for meshes **[impl]**. Every `visible` paged mesh joins the
LoD traversal and pins its root page, and its root chunk goes to the head of the fetch list by
distance from the camera, whatever direction it lies in. Detail chunks follow in visual-importance
order across all meshes: `size / distance × foveation`, where foveation is a cone about the view
direction, not the frustum, and never drops below `behindFoveate` **[src]**. So Spark already
fetches on-screen detail before off-screen detail, but it still fetches off-screen detail
whenever budget and pages remain, and it always fetches every drawn mesh's root first. **The
app's choice of what to load and what to make visible is what decides where bandwidth and pages
go.**

> **Status of these rules.** Every layer and the lifecycle here are the ones proven in a MapLibre
> integration. Load order (B) and the drawn set (C) rank by distance from the view centre only;
> view direction plays no part in either. Spending less off screen is left to foveation (D).

## Loaded is not drawn

| State | Mesh | Pool pages | Requests |
|---|---|---|---|
| Queued | none | none | none |
| Loading | constructing (header fetch) | none yet | `.rad` header |
| Loaded, drawn | in scene, `visible = true` | root page pinned + detail chunks | root, detail chunks |
| Loaded, hidden | in scene, `visible = false` | reusable at once; all freed after `lodCleanupTimeoutMs` | none |
| Unloaded | `mesh.dispose()`, removed | freed | none |

Why the split: each drawn paged mesh pins its root page **[impl]**. In the reference deployment,
drawing all 95 loaded tiles took 95 of 128 pages for roots and left 33 for detail. Drawing only
the nearest 64 (half the pool) gave 64 roots and 64 detail pages, and zooming in fetched 11
chunks instead of 6.

## The four layers

| Layer | Decides | Rule | Why |
|---|---|---|---|
| A. Queue | Which captures may load at all | Captures in z14 index tiles that meet the view's ground footprint, clipped to a radius (default: 2 km), plus one ring | Nothing outside is requested |
| B. Load order | Which queued capture loads its `.rad` header next (≤ 3 at once) | Nearest the view centre, against the newest view each time one is picked | Header requests share the origin's 6 HTTP/1.1 connections with chunk fetchers |
| C. Drawn set | Which loaded meshes are `visible` | The `drawLimit` loaded captures nearest the view centre; all others `visible = false` | A hidden mesh's root leaves the head of the fetch list and it requests no detail chunks |
| D. Inside Spark | Where the detail budget goes, and so which detail chunks are fetched first | Lower `behindFoveate` (e.g. 0.1) and `coneFoveate` to spend less outside the view cone | Foveation scales each node's heap priority, which sets both the budget split and the detail-chunk fetch order **[src]**. Reduces, never removes, off-screen spending |

## Layer A: the queue

- Plan when the camera stops (`moveend`), when the view settles, and when the layer is shown or
  attached. Planning on `moveend` starts lookups before every other source finishes.
- Fetch the index at z14 only. **Dedupe by `splat_id`**: a capture arrives once per MVT tile whose
  buffer covers it.
- Use a count cap, not a radius, for what is drawn: 100 m tiles put ~78 within 500 m, and a radius
  bounds nothing as the mosaic grows.
- Unload (dispose) captures beyond a keep radius larger than the farthest a capture can be queued
  from (default: 10 km vs ~9.1 km), so a capture just loaded is not unloaded at once.
- Cap loaded + loading captures (default: 256). When full, unload the farthest loaded capture
  only if it is farther than the one due; never evict one still loading.

## Layer B: load order

- Concurrency 3 header loads. A load = `new SplatMesh({ url, paged: true })` through
  `await mesh.initialized` (the `.rad` header only).
- Rank by distance from the view centre (the camera's ground point ahead, or the map centre),
  each time a load is picked, against the view at that moment, not when queued: after a move,
  the captures under the new view must not wait behind those queued for the old one.
- Ties: keep the order found.
- A load that finishes after its capture was dropped must be disposed, not added; it holds its
  concurrency slot until then.
- **Failed loads** stay known and are not retried in a loop; surface them in status.

## Layer C: drawn set

```
drawn = the drawLimit loaded captures nearest the view centre
        (every loaded capture when there are no more than drawLimit)
everything else loaded: visible = false (stays loaded, in the scene)
```

- Ties: keep load order.
- **`drawLimit = floor(poolPages × ROOT_SHARE)`**, `ROOT_SHARE` 0.5 → 64 with 128 pages, 48 with
  96. Read the pool from the renderer (`spark.maxPagedSplats / 65536`), not a constant.
- **Recompute** on every plan (the camera stopped) and after every finished load, not per frame:
  the set does not change while the camera moves. Request a frame only when the set changed. A
  capture that finishes loading while the layer is hidden joins hidden.
- **Returning is cheap**: a capture leaving the drawn set keeps reusable pages until
  `lodCleanupTimeoutMs`. Keep it ≥ 3000 so a capture that just left the set shows sharp at once
  when the view comes back.
- **Unload with `mesh.dispose()`** and remove it from the scene.
- **One shared ground height** (e.g. median `ground_z`) avoids steps between adjacent tiles;
  per-tile `ground_z` is exact for each tile but can step at edges.
- **Fixed anchor.** Build the scene frame at an anchor and move it only when the view settles far
  away (default: 20 km). Recentring every frame makes tiles slide while dragging (Spark caches
  each mesh's world transform one tick late).
- Whole-mosaic overview: `drawLimit` is what matters. Raise the pool until
  `pages × ROOT_SHARE` ≥ tiles in view, or accept a coarser overview.

**Trade-off.** The drawn set ignores view direction, so some of the `drawLimit` meshes can be
behind or beside the camera: each still pins its root page and its root is fetched first. In
return, turning in place never changes the set, so nothing flickers or re-streams on a turn and
the set needs no per-frame work. To spend less off screen, lower `behindFoveate` (layer D), or
lower `ROOT_SHARE` so fewer meshes are drawn.

Tuning `ROOT_SHARE`:

| Situation | Change |
|---|---|
| Close-up detail too low, many tiles on screen | Bigger pool, or `ROOT_SHARE` 0.25–0.4 |
| Distant tiles missing (holes at the horizon) | Bigger pool; `ROOT_SHARE` up to 0.6 |
| Memory priority | Keep 0.5, shrink the queue radius (layer A) |

## Layer D: inside Spark

Spark ranks detail chunks by the heap priority of the node that first needs them
(`size / distance × foveation`), across all drawn meshes **[src]**. Foveation therefore moves both
how much budget a region gets and how early its chunks are fetched. It reduces, never removes,
off-screen spending.

- `behindFoveate` 0.1 (default 0.2) halves the priority of everything 90° or more off the view
  direction (beside as well as behind).
- `coneFoveate` 0.3 (default 0.4) lowers the priority at the 120° cone edge and the ramp from
  there to 90°.
- `coneFov0` (default 90°) is the full-detail cone. On wide screens whose horizontal half-FOV
  exceeds 45°, the screen's left and right edges are already foveated; widen `coneFov0` if edge
  detail matters.
- All are `SparkRenderer` fields; after changing them at runtime set `spark.lodDirty = true`.
  The same fields on a `SplatMesh` override the renderer for that mesh.
- Deep detail streams one chunk level per LoD round (fetch → upload → re-traverse), so a smaller
  drawn set and more `numLodFetchers` shorten time-to-sharp more than foveation does.

## Measuring it

Before and after, from the same view, run the console probe (SKILL.md, step 5). Look at
`wantedChunks` (how long the list is), `roots` vs `detailPages`, and the time until
`wantedChunks` stops changing. If the first seconds after a move are all root chunks, layer C is
drawing too many meshes.
