# MapLibre (or GeoLibre) custom layer

On a Web Mercator map the standalone recipe needs six changes. `templates/maplibre-frame.ts`
holds the two that are math (steps 1 and 3) and the renderer's size (step 6), with tests in
`maplibre-frame.test.ts`; copy rather than rederive.

## 1. Split the camera, into a `PerspectiveCamera`

MapLibre hands a custom layer one combined clip-from-local matrix. Spark needs a perspective
projection and a rigid view separately (it culls in view space and reads focal lengths from the
projection). Build the matrix as `mainMatrix × model` (MapLibre v5+:
`args.defaultProjectionData.mainMatrix`, which takes unit Mercator coordinates to clip space; not
`modelViewProjectionMatrix`, which silently puts everything outside the frustum), decompose it
into `P · V` with `decomposeCamera` (`templates/maplibre-frame.ts`) and set:

```ts
const camera = new THREE.PerspectiveCamera(); // NOT new THREE.Camera()
camera.matrixAutoUpdate = false;
camera.matrixWorldAutoUpdate = false;

// each render:
const { projection, view } = decomposeCamera(clipFromLocal);
camera.projectionMatrix.copy(projection);
camera.projectionMatrixInverse.copy(projection).invert();
camera.matrixWorldInverse.copy(view);
camera.matrixWorld.copy(view).invert();
// never call camera.updateProjectionMatrix(): it would overwrite P from fov/aspect
```

Why `PerspectiveCamera`: Spark computes its pixel limit only for `PerspectiveCamera` /
`OrthographicCamera`, from `projectionMatrix.elements[5]` **[impl]**. With a plain `THREE.Camera`
the limit is 0 and `lodRenderScale` is ignored. When moving an existing layer from
`THREE.Camera` to `PerspectiveCamera`, the LoD changes (sub-pixel splats stop being expanded), so
compare before and after with the console probe (SKILL.md, step 5).

## 2. A fixed anchor, not the map centre

Build the model frame at an anchor; place each mesh at its double-precision offset from it. Move
the anchor only when the view settles far away (20 km is a good default). Recentring every frame makes
tiles slide while dragging, because Spark caches each mesh's world transform one tick late.

## 3. Stretch each axis separately

The map draws a true metre as `R/N(φ)` map metres east and `R/M(φ)` north (0.99828 and 1.00381 at
Taipei; `trueMetreAxes(lat)` in `templates/maplibre-frame.ts`). Spark reduces `mesh.matrix` to one
uniform scale, so pass the per-axis part as a world modifier (`makeStretch` in the same file):

```ts
const { dyno } = spark;
const origin = new dyno.DynoVec3({ value: new THREE.Vector3() });
const scale = new dyno.DynoVec3({ value: new THREE.Vector3(east, north, 1) });
const worldModifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
  const { center } = dyno.splitGsplat(gsplat!).outputs;
  const moved = dyno.add(origin, dyno.mul(scale, dyno.sub(center, origin)));
  return { gsplat: dyno.combineGsplat({ gsplat, center: moved }) };
});
const mesh = new SplatMesh({ url, paged: true, worldModifier });
// after placing the mesh: origin.value.copy(meshTranslation); mesh.updateVersion();
```

`covSplats: true` with `paged: true` throws `CovSplats requires ExtSplats` in 2.4.0: use this
modifier instead.

## 4. Ground the tiles

The map has no terrain: lower each tile by `ground_z × scale`, or all by one shared height (the
median `ground_z` of the mosaic; 25.85 m for the Taipei captures) to avoid steps between tiles.

## 5. Render on demand

- Render inside the custom layer's `render` with MapLibre's GL context:
  `new WebGLRenderer({ canvas, context: gl })`, `autoClear = false`.
- Set `antialias: false` on the **map** canvas too.
- Repaint (`map.triggerRepaint()`) only from `SparkRenderer`'s `onDirty` callback and when the
  drawn set changes, not every frame, so the map can go idle. Spark's cleanup and LoD only run
  while it renders.
- Splats test depth but do not write it: extruded buildings in front hide them correctly.

## 6. Keep the renderer at the canvas's size

three.js reads the canvas size once, when the renderer is made, and never again; MapLibre resizes
its canvas on its own (`map.resize()`, a container resize, a `devicePixelRatio` change). A stale size is invisible while three's state reset sets the
viewport, because that reads the canvas's live size. It shows when Spark returns to the canvas
with `setRenderTarget(null)` after drawing to its own target, which it does on every frame that
regenerates splats (every frame of a drag) **[impl]**: three then sets the viewport from its stored size.
Measured at DPR 2 with the renderer made at 1116 × 842 and the buffer at 2232 × 1572: the splats
drew into the bottom-left quarter and seemed to jump, and Spark sized each splat for half the
resolution, because it reads `renderSize` from the same stored size **[impl]**.

`fitRendererToCanvas(renderer, gl.canvas)` (`templates/maplibre-frame.ts`):

- Call it in `onAdd`, after the renderer exists, and on every map `resize` event
  (`map.on("resize", …)`, and `map.off` in `onRemove`). It calls
  `renderer.setSize(canvas.width, canvas.height, false)` only when the size changed, and never for
  a zero-size canvas (a hidden container).
- Size to the canvas (`canvas.width × canvas.height`, device pixels, pixel ratio 1), not to
  `gl.drawingBufferWidth/Height`. The two are equal unless the browser allocated a smaller buffer
  than the canvas asks for; then `setSize` with the buffer's size would write it into
  `canvas.width` and shrink MapLibre's canvas. The canvas's size is also the viewport MapLibre's
  painter sets.
- Never inside `render` or `prerender`: `setSize` writes `canvas.width`, and that clears the
  drawing buffer even to the same value, erasing what MapLibre drew this frame. On `resize`,
  MapLibre redraws the whole frame next.
- Never call `setPixelRatio` on this renderer: it calls `setSize` with the renderer's stored size,
  which resizes MapLibre's canvas to that size × the new ratio (in the app it shrank it). The map owns the pixel ratio; the renderer follows the canvas.

## Planning hooks

- Plan (load layers A–C) on `moveend` and on `idle`; rebase and unload on `idle` only.
- Query the index at z14, for the tiles meeting the view's ground footprint within the queue
  radius plus one ring.
- Below a minimum zoom (z15 is a good default) load nothing new and draw nothing.
- Read `lng`/`lat` from properties; the point geometry is quantized.
