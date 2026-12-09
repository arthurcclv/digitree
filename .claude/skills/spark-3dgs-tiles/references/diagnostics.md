# Diagnostics

## Console probe

Reads Spark internals (`pager`, `fetchPriority`, `pageFreelist`, `freeablePages`, `lodMeshes`):
not public API, checked in 2.4.0, may be renamed on upgrade.

```js
function sparkProbe(s) {
  const p = s.pager;
  const wanted = p?.fetchPriority ?? [];
  const roots = wanted.filter((e) => e.chunk === 0).length;
  return {
    budget: (s.lodSplatCount ?? s.defaultSplatTarget()) * s.lodSplatScale,
    maxPages: p?.maxPages,
    freePages: p?.pageFreelist.length,        // 0 = pool full
    freeablePages: p?.freeablePages.length,   // resident but not needed now (reusable)
    wantedChunks: wanted.length,              // >> maxPages = pages are the bottleneck
    roots,                                    // = drawn paged meshes; each pins a page
    detailPages: (p?.maxPages ?? 0) - roots,
    lodMeshes: s.lodMeshes.length,            // meshes in the LoD (visible ones)
    renderSize: [s.renderSize.x, s.renderSize.y], // must equal the canvas's width × height
    canvasSize: [s.renderer?.domElement.width, s.renderer?.domElement.height],
    cameraOk: "PerspectiveCamera or OrthographicCamera, else lodRenderScale is ignored",
  };
}
console.table(sparkProbe(sparkRenderer));
```

Sample it at three moments: right after a move, after 5 s, and at rest. In the reference
deployment a still view settles within ~5 s, and a moving camera refetches ~19 chunks/s at 128
pages and ~11 at 256 (~1.1 MB each).

## Symptoms

| Observed | Diagnosis | Fix |
|---|---|---|
| `freePages` 0 and `wantedChunks` ≫ `maxPages` | Too few pages | Raise `maxPagedSplats`, or draw fewer meshes |
| `roots` close to `maxPages` | Too many drawn meshes | Lower `drawLimit` / `ROOT_SHARE` (layer C) |
| First seconds after a move: only root chunks arrive | Drawn set too large, roots ahead of all detail | Same as above |
| Many free pages, still blurry close up | Budget too low | Raise `lodSplatScale` |
| On a map: splats draw into the bottom-left corner or jump while dragging; `renderSize` smaller than `canvasSize` | The renderer kept the size it was made at; Spark's `setRenderTarget(null)` sets the viewport from it **[impl]** | `fitRendererToCanvas` (integration-maplibre.md, step 6) |
| Changing `lodRenderScale` changes nothing | Camera is not Perspective/Orthographic | Use `PerspectiveCamera` (on a map: decompose the matrix into it) |
| Leaves resident, budget and pages ample, shapes/orientations still "blunt" | RAD 8-bit quantization | Rebuild RAD with F16 attributes, `pagedExtSplats: true` |
| Stripes or jitter close up | float16 centres | `pagedExtSplats: true`, or move the scene near the origin before building |
| A capture back in the drawn set is coarse, then sharpens | Its pages were reused or released | Keep `lodCleanupTimeoutMs` ≥ 3000 |
| Off-screen captures fetched before visible ones | Load order and drawn set rank by distance only, by design (layers B and C): an off-screen drawn mesh's root is fetched first | Lower `behindFoveate` / `coneFoveate` for detail (layer D); lower `ROOT_SHARE` for fewer roots |
| `# paged SplatMeshes exceeds maxPages` warning | More drawn paged meshes than pages | Cap the drawn set |
| Low frame rate | MSAA on, or budget too high | `antialias: false`; lower `lodSplatScale` or raise `lodRenderScale` |
| Tiles float ~25 m up | Not lowered by `ground_z` | z offset `-ground_z × scale` |
| Tiles rotated ~0.6° or off by up to 0.27 m | Heading ignored, or geometry used for position | Apply `heading_deg`; read `lng`/`lat` properties |
| Tiles slide while panning, snap back at rest | Origin moved every frame | Fixed anchor, moved only when the view settles far away |
| Header loads, no chunks | Proxy strips `Range`, or wrong chunk path | `curl -H 'Range: bytes=0-15'` on the `.rad` must return `206` |
| `CovSplats requires ExtSplats` | `covSplats` with `paged` | Use the world-modifier stretch |
| Server errors (refused, CORS, mixed content) | — | Run `scripts/check-server.sh`; its fixes are in the tile-server contract, *Server checks* |

## Limits of the numbers

The figures come from one deployment (two captures, one machine). Use them as orders of
magnitude, and measure the user's own views.
