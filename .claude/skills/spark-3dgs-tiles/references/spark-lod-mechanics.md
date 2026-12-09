# How Spark's paged LoD works

Sources: Spark 2.4.0 `dist/spark.module.js` (5-digit line numbers below are from that file; **[impl]**)
and the Spark source at `9e7ecaf` (3-digit line numbers, `lod_tree.rs`; **[src]**): `src/SparkRenderer.ts`
`driveLod`, `src/SplatPager.ts`, `rust/spark-rs/src/lod_tree.rs`, `rust/spark-lib/src/rad.rs`.

## Contents
- Why streamed splats look blurry
- The LoD tree
- One LoD update
- The page pool
- Fetch order
- Releasing a hidden mesh (`lodCleanupTimeoutMs`)
- RAD encoding

## Why streamed splats look blurry

Usually not the budget alone. One of:

1. **Too few pool pages**: the chunks needed cannot be resident, so Spark draws coarser parents.
   Raising `lodSplatScale` does nothing here.
2. **Too small a budget** (`lodSplatCount × lodSplatScale`): blurry however big the pool.
3. **Camera is not `PerspectiveCamera` / `OrthographicCamera`**: the pixel limit is 0 and
   `lodRenderScale` has no effect.
4. **8-bit quantized attributes in the RAD file**: encoding loss; `pagedExtSplats` cannot undo it.
5. **Too many drawn meshes**: every drawn paged mesh pins a root page (see *Fetch order*).

## The LoD tree

- `build-lod` builds a tree whose **leaves are the original splats**; inner nodes are merged,
  coarser splats. Roughly 1.25–1.5× the original count.
- Each node stores `center`, `size` (~1σ, f16), `child_start`, `child_count`.
- `--rad-chunked` cuts the tree, in order, into **chunks of 65,536 splats**: one `.radc` each.
  Chunk 0 is the root chunk.

## One LoD update

`driveLod` (12654) computes **[impl]**:

- `maxSplats = (lodSplatCount ?? defaultSplatTarget()) × lodSplatScale`
  - `defaultSplatTarget()`: Quest 500 K, Vision Pro 750 K, Android 1 M, iOS 1.5 M, else 2.5 M (12652).
- `pixelScaleLimit = 2 / projectionMatrix.elements[5] / renderSize.y × lodRenderScale` for
  `PerspectiveCamera` (12658); an Orthographic variant; **0 for any other camera**.
  It reads only `elements[5]`, so a `PerspectiveCamera` with an overridden `projectionMatrix` works.

Then a worker runs the traversal. `lodTraverseMode` defaults to `"standard"`, which is
`traverse_lod_trees` in `rust/spark-rs/src/lod_tree.rs` (412–597); `"dynamic"` selects
`dynamic_traverse_lod_trees`, not covered here. **[src]** = read in the Spark source at
`9e7ecaf` (`package.json` 2.4.0); the npm dist's worker selects the function the same way.

`traverse_lod_trees` **[src]**:

- **One max-heap for all meshes.** Each mesh whose root page is resident pushes its root node
  (meshes whose root chunk has not arrived are skipped in JS, 12825). The heap is keyed by
  `size / distance × foveation × mesh.lodScale` (`compute_pixel_scale`, 600–628), so the budget is
  shared: a large, near, on-axis node of any mesh is expanded before a small, far or off-axis one.
- Popping the largest node:
  - value ≤ `pixelScaleLimit` → **stop**: everything left is below a pixel;
  - leaf → emit it;
  - expanding would pass `maxSplats` → **stop**; the whole frontier is emitted as is;
  - otherwise the first and last chunk of its children are **touched** (recorded once each, in
    order), then, if either chunk is not resident, the node is emitted unexpanded; else its
    children are pushed (those already ≤ `pixelScaleLimit` are emitted directly).
- **Streaming goes one chunk level per round.** A chunk below a non-resident chunk cannot be
  touched until that chunk arrives, is uploaded, and the LoD re-runs (an upload sets `lodDirty`,
  12772). Deep detail takes several fetch → upload → traverse round trips.

Foveation (`compute_pixel_scale`) **[src]**, with `dot` = cosine of the angle off the view
direction:

| Angle off the view direction | Factor |
|---|---|
| ≤ `coneFov0` / 2 (45°) | 1 |
| 45° → `coneFov` / 2 (60°) | linear 1 → `coneFoveate` (0.4) |
| 60° → 90° | linear `coneFoveate` → `behindFoveate` (0.2) |
| ≥ 90° (beside or behind) | `behindFoveate` |

It is a cone about the view direction, not the frustum: on a wide screen the left and right
edges (horizontal half-FOV past 45°) already get less than 1, and regions off screen still get
up to 0.4 of their size-based priority.

The update re-runs only when the camera moves or turns past a threshold, `maxSplats` or
`pixelScaleLimit` change, or the set/versions of LoD meshes change (12673–12685). Force one with
`spark.lodDirty = true`.

## The page pool

`SplatPager`, used when meshes are `paged: true`.

- **One page = 65,536 splats = one chunk.** Chunks load whole.
- Size `maxPagedSplats`, a multiple of 65,536. Default pages: desktop 256, other mobile 128,
  iOS 96 (12293) **[impl]**. Allocated once; it never grows.
- Bytes per splat: 16 (PackedSplats, `pagedExtSplats: false`, centre in float16) or 32
  (ExtSplats, `pagedExtSplats: true`, centre in float32). One copy on GPU and one on CPU; SH in
  separate textures. So 128 pages × 32 B = 256 MB GPU + 256 MB CPU.
- A view uses only part of most chunks, but each chunk takes a whole page, so a view needs
  several times more pages than its budget in whole chunks. (An earlier study, not kept in this
  repo and not reproduced, put a 2.5 M budget at ~290 pages; treat that as unverified.)
- `numLodFetchers` (default 3) chunk fetches in flight; they share 4 workers
  (`SplatWorkerPool`, `maxWorkers = 4`) **[impl]**, so > 4 gains nothing. They share the origin's
  6 HTTP/1.1 connections with everything else.

## Fetch order

`updateLodInstances` rebuilds `pager.fetchPriority` on every LoD update (12815; list built at 12867–12880) **[impl]**:

1. **The root chunk (chunk 0) of every drawn paged mesh**, sorted by distance from the mesh's
   world position to the **camera position**. Direction is ignored: a mesh behind the camera
   ranks like one in front.
2. **Then every detail chunk the traversal touched, in the order it first touched them**
   **[src]** (chunk 0 entries are skipped here, 12874). The heap pops the largest
   `size / distance × foveation` first, so this is **visual importance order across all meshes**:
   chunks under big, near, on-axis nodes first; chunks for off-axis or behind regions later,
   their priority scaled by `coneFoveate` / `behindFoveate`. Two consequences:
   - **Resident chunks are listed too.** A chunk the traversal walks through is touched whether
     or not it is resident, so chunks in use hold their place (and their page) in the list.
   - **Nothing past the budget is listed.** Traversal stops at `maxSplats` or the pixel limit, so
     chunks only a bigger budget would reach are never requested.

`driveFetchers` (10255) walks that list in order, counting resident, in-flight and new entries
alike: the first `maxPages` entries are *needed*; fetches start for missing ones among them, up to
`numLodFetchers` at a time. Resident pages outside them are *freeable* and are reused LRU when a
new chunk arrives and the freelist is empty (`allocateFreeable`, 10318; `processFetched`, 10333).

Consequences:

- **Spark culls no mesh by frustum or distance.** Every `visible` paged mesh joins the traversal
  and its root sits at the head of the fetch list.
- **A drawn mesh's root page is never freed** while it is within the first `maxPages` entries.
  Measured (95 drawn tiles, 128 pages): 95 roots, 33 pages left for detail, and the first 7 s
  went to roots (127 MB) before any detail chunk.
- If more paged meshes are drawn than `maxPages`, Spark warns
  `# paged SplatMeshes exceeds maxPages` once.

## Releasing a hidden mesh (`lodCleanupTimeoutMs`)

`cleanupLodTrees` (12901) runs at the end of every LoD drive **[impl]**:

- It only considers meshes **not** in the current LoD mesh list, i.e. `visible = false`, removed
  from the scene, or under a hidden parent. A visible mesh off screen is never released.
- Once a mesh has been unrendered for `lodCleanupTimeoutMs` (default 3000), Spark frees **all** its
  pages to the freelist, drops its fetch entries, disposes its worker-side LoD tree and index
  texture (`removeSplats`, 10207).
- **Before** the timeout its pages are already *freeable*: it is no longer in `fetchPriority`, so
  new chunks reuse its pages LRU (oldest first) as soon as the freelist runs out.

So the timeout does **not** make on-screen splats sharpen faster. It decides:

| | Short (≈500–1000 ms) | Long (≥ 5000 ms, or `Infinity`) |
|---|---|---|
| Hidden mesh shown again | Pages gone: rebuild tree, re-stream from the root, coarse first | Pages not yet reused are still there: sharp at once |
| Memory | Worker LoD tree + index texture freed sooner. The pool is fixed either way | Held longer (CPU side only) |
| Drawn set flickering at its edge | Refetches each flip | Acts as hysteresis |

Cleanup only runs while Spark renders: with render-on-demand (`onDirty`), an idle view does not
release anything until the next frame.

## RAD encoding

`build-lod` defaults (from the source study):

| Attribute | Encoding | Precision |
|---|---|---|
| center | `F32LeBytes` | lossless |
| alpha | `F16` (`R8` if max ≤ 1) | — |
| rgb | `R8Delta` | ~0.005 per step |
| scales | `Ln0R8` (8-bit log, range ≥ [-12, 9]) | ~8.6% per step, ±4% per axis |
| orientation | `Oct88R8` | ~0.7° per step |
| SH | `S8` | 8-bit |

- Quantized in the file: `pagedExtSplats` only picks 16 B or 32 B **in the pool**.
- With `pagedExtSplats: false`, even high-precision files are requantized into the pool and
  centres become float16 (stripes/jitter close up or far from the origin).
- No CLI flag sets these encodings; it needs a source change (`RadEncoder.with_*_encoding()` →
  F16). The browser decoder reads F16. Files grow ~2.1×.
- Keep `--quality`, `--gsplat`, `--max-sh=3`; leave `--cluster-sh` off when judging quality.
