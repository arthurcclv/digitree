# three.js layer host — spec

Source of truth for how a three.js layer shares MapLibre's GL context.
Behaviour changes here require this file to change first.

Module: `src/lib/three/` — `index.ts` (`ThreeLayer`, `projection`,
`mercatorFrame`, `decomposeCamera`, `PREMULTIPLIED_OVER`),
`threeLayer.test.ts`, `decomposeCamera.test.ts` and its fixtures
`mainMatrix.fixtures.json`. The five custom-layer classes (`ThreeTreeLayer`,
`ThreeSunlightLayer`, `ThreeTemperatureLayer`, `ThreeAoLayer`,
`ThreeSplatLayer`) extend `ThreeLayer`.

## Purpose

Every three.js layer on a MapLibre map must follow the same rules. Getting one
wrong fails silently, as a blank or washed-out map (DECISIONS 2026-09-22:
*`renderingMode: "3d"`*, *`mainMatrix`*). Before this module, each of the four
classes wrote the rules out for itself:

- `renderingMode: "3d"`, to share MapLibre's depth buffer;
- one `WebGLRenderer` on MapLibre's canvas and context, with
  `autoClear = false`. It is kept across `setStyle` (a style change removes
  and re-adds the layer against the same context) and rebuilt only when the
  context changes;
- `resetState()` around every pass of three.js work;
- projection from `defaultProjectionData.mainMatrix`, never
  `modelViewProjectionMatrix`;
- a model matrix from a Mercator origin and a metre scale, with `y` flipped;
- premultiplied colour, because MapLibre blends with
  `ONE, ONE_MINUS_SRC_ALPHA`;
- `idle` bursts coalesced into one "the view settled" callback, and
  `moveend` passed on as "the camera stopped" (`viewMoved`).

They had already drifted apart. Tree and sunlight reset state only **before**
`render`; temperature and AO reset before and after. The sunlight spec says
"before and after each pass". This module keeps the rules in one place, and
each layer implements only its own passes.

## `ThreeLayer`

An abstract base class that implements `CustomLayerInterface`:

```ts
abstract class ThreeLayer implements CustomLayerInterface {
  abstract readonly id: string;
  readonly type = "custom";
  readonly renderingMode = "3d";

  protected map: MapLibreMap | null;
  protected gl: WebGL2RenderingContext | null;
  protected renderer: THREE.WebGLRenderer | null;

  onAdd(map, gl): void;      // owned by the base; see Lifecycle
  onRemove(): void;          // owned by the base
  dispose(): void;           // subclasses extend it and call super.dispose()

  // Optional hooks a subclass implements:
  protected contextChanged?(renderer): void; // a new renderer on a new context
  protected attached?(): void;               // after every onAdd
  protected viewSettled?(): void;            // idle, coalesced
  protected viewMoved?(): void;              // moveend

  // Helpers:
  protected pass(fn: (renderer) => void): void;  // resetState before and after
  protected repaint(): void;                     // map?.triggerRepaint()
}
```

**`render` and `prerender` stay in the subclass.** MapLibre gives every
custom layer that *has* a `prerender` method an offscreen pass, with a state
setup and teardown every frame (`hasOffscreenPass()` is
`prerender !== undefined`). So the base defines neither. Sunlight, AO and
temperature declare a `prerender`, and tree does not, as today. Every block of
three.js drawing is wrapped in `this.pass(...)`. Temperature's `prerender`
only publishes its DAG node and draws nothing, so it does not use `pass`.

### Lifecycle

- **`onAdd(map, gl)`.** Stores `map`. If there is no renderer yet, or `gl` is
  not the context the renderer was made on, it disposes the old renderer,
  makes a new one (`canvas: map.getCanvas(), context: gl`,
  `autoClear = false`), and calls `contextChanged(renderer)`. There the layer
  drops GPU resources tied to the old context and probes capabilities: AO and
  sunlight drop their render targets and read `EXT_color_buffer_float`. If
  the layer implements `viewSettled`, it subscribes to `idle`; if it
  implements `viewMoved`, to `moveend`. It subscribes to `resize` and
  matches the renderer's size to the canvas (*Renderer size*).
  Last, it calls `attached()`: tree refreshes, and sunlight and AO replan.
- **`onRemove()`.** Unsubscribes from `idle`, `moveend` and `resize`, and drops `map`. It keeps the
  renderer, because a style change re-adds the layer against the same
  context.
- **`viewSettled()`.** A burst of `idle` events inside one task calls it
  **once**, on a microtask, as the three layers each did by hand. A layer
  that does not implement it is never subscribed to `idle` (temperature).
- **`viewMoved()`.** Called on every `moveend`: the camera has stopped, but
  the map's sources may still be loading. It is for work that should start
  as soon as the view is known and needs nothing else to have loaded (the
  splat layer's plan). It is not coalesced: each gesture ends with one
  `moveend`, and a layer's plan is cheap to repeat. Only the splat layer
  implements it; a layer that does not is never subscribed to `moveend`.
- **`dispose()`.** Disposes the renderer and forgets `gl`. It is for map
  teardown only, and is reached through the layer's mount.

### `pass(fn)`

Calls `fn(renderer)` between `renderer.resetState()` calls, **before and
after**. It does nothing when there is no renderer. Every block of three.js
drawing in `render` or `prerender` goes through it. A layer that must answer
without a renderer (sunlight resolving pending probes as `none`) does that
outside `pass`.

This is the one behaviour change: tree's and sunlight's `render` now also
reset **after** drawing. MapLibre marks its own state dirty after a custom
layer (`context.setDirty()`), so no visible change is expected. The reset
leaves nothing of three.js bound between frames, and it brings sunlight back
in line with its spec.

### Renderer size

The renderer's size is the canvas's **backing size**, `canvas.width ×
canvas.height` of the context's canvas (`gl.canvas`), in device pixels, at a
pixel ratio of 1: `renderer.getDrawingBufferSize()` equals it. That is the
viewport MapLibre's own painter sets. It is normally the drawing buffer's size
too. When the browser allocates a smaller drawing buffer than the canvas asks
for (a large canvas at a high pixel ratio, or memory limits),
`gl.drawingBufferWidth/Height` fall short, and the canvas size still wins:
`setSize` writes `canvas.width` and `canvas.height`, so any other value would
resize MapLibre's canvas. three.js reads the canvas
size once, when the renderer is made, and never again; MapLibre resizes the
canvas on its own (`map.resize()`, a container resize, a `devicePixelRatio`
change). A stale size is invisible while `resetState()` sets the viewport,
because three's state reset uses the canvas's live size. It shows as soon as
a pass calls `setRenderTarget(null)` after drawing to a target of its own:
three then sets the viewport from its stored size. With the renderer made at
1116 × 842 and the buffer at 2232 × 1572 (DPR 2), Spark's frames that
regenerate its splats (every frame of a drag) drew them into the bottom-left
quarter, and Spark sized each splat for half the resolution, because it reads
`renderSize` from the same stored size.

- The base matches the size in `onAdd`, after the renderer exists, and on
  every MapLibre `resize` event: `renderer.setSize(w, h, false)` with `w`,
  `h` the canvas's `width` and `height`, only when they differ from the
  stored size. A zero-size canvas (a hidden container) is left alone.
- Never inside `render` or `prerender`. `setSize` writes `canvas.width` and
  `canvas.height`, and assigning either clears the drawing buffer even to the
  same value, so mid-frame it would erase what MapLibre has drawn. On
  `resize`, MapLibre has just resized the canvas and redraws the whole frame
  next.
- The pixel ratio is never changed from three's default 1.
  `setPixelRatio` calls `setSize` with the old size, so it would shrink
  MapLibre's canvas.
- AO's explicit `setViewport` to the drawing buffer stays. It is
  redundant while the drawing buffer is the canvas's size, and harmless.
  When the browser allocates a smaller buffer, AO's composite uses the
  buffer's size while the base uses the canvas's.

## Helpers

- **`projection(args, model): THREE.Matrix4`** is
  `args.defaultProjectionData.mainMatrix × model`. It is the one place the
  MapLibre v6 hand-off is written. The cast from gl-matrix's `mat4` is inside
  it. Tree, sunlight and temperature set their camera's `projectionMatrix`
  from it. AO multiplies it into its own shader uniforms.
- **`mercatorFrame(origin, metre): THREE.Matrix4`** is a translation to
  `origin` (a Mercator point: `x`, `y`, and `z`, default 0) times
  `scale(metre, −metre, metre)`. It maps a local frame in metres (`x` east,
  `y` north, `z` up) onto Mercator, whose `y` points south. Sunlight and
  temperature (from a domain's centre), AO (from its frame's origin) and tree
  (then rotated so its meshes' `y` is up) build on it.
- **`decomposeCamera(clipFromLocal): { projection, view }`** splits
  `projection(args, model)` back into a perspective `P` (its `w` row exactly
  `(0, 0, −1, 0)`) and a rigid `V` (det +1), with `P · V` equal to the input
  times one positive scale. It is for a renderer that needs view space: Spark
  culls in view space and sizes each splat from `P[0][0]`, `P[1][1]` and a
  perspective Jacobian, which a combined matrix breaks. Method: scale by
  `1 / |w row's 3×3 part|`; the view's z row is minus the w row; Gram–Schmidt
  on the y row, then the x row, gives the view's other rows and `P`'s focal
  lengths, skew and principal point; the translation follows by
  back-substitution, and `P`'s depth row `(0, 0, A, B)` from the z row, so
  depth matches MapLibre's exactly. It throws on a non-finite input, a
  missing w row (orthographic), a reflection (`det V < 0`), or a depth row off
  the view's z axis (relative residual > 1e-9). The splat layer is its only
  user (`src/layers/splat/specs/spec.md`, *The camera*).
- **`PREMULTIPLIED_OVER`** holds the blend parameters for a `ShaderMaterial`
  that emits premultiplied colour composited *over* the frame:
  `CustomBlending`, `ONE, ONE_MINUS_SRC_ALPHA` for colour and alpha. The
  sunlight and temperature overlays spread it. The tree's standard materials
  keep `premultipliedAlpha: true`, three's own form of the same rule. The
  sunlight light pass keeps its additive blend, because it accumulates
  optical depth and is not composited.

## Invariants

All asserted by vitest, on a fake map and a fake context. The base makes its
renderer through a protected `createRenderer(map, gl)`, which a test subclass
overrides, so no WebGL is needed.

1. Two `onAdd` calls with the same `gl` make one renderer and call
   `contextChanged` once. A different `gl` disposes the old renderer, makes a
   new one, and calls `contextChanged` again.
2. `onRemove` keeps the renderer and unsubscribes from `idle`, `moveend`
   and `resize`.
3. Several `idle` events in one task call `viewSettled` once. A layer without
   `viewSettled` never subscribes to `idle`. A `moveend` calls `viewMoved`
   once, and a layer without `viewMoved` never subscribes to `moveend`.
4. `pass` calls `resetState` before and after `fn`, and does nothing without a
   renderer.
5. `projection` reads `mainMatrix`. Given arguments whose `mainMatrix` and
   `modelViewProjectionMatrix` differ, the result follows `mainMatrix`.
6. `mercatorFrame(origin, metre)` maps local `(x, y, z)` to
   `(origin.x + metre·x, origin.y − metre·y, origin.z + metre·z)`.
7. No file under `src/layers/` constructs a `WebGLRenderer`, calls
   `resetState`, or reads `mainMatrix`. `lib/tiles/structure.test.ts` reads
   the source files, and it also adds `lib/three` to the shared modules that
   must not import a layer.
8. Each of the five classes is a `ThreeLayer` and declares `prerender`
   exactly when it did before: sunlight, AO and temperature do; tree and
   splat do not.
9. `decomposeCamera` recovers a known perspective and view, keeps an
   off-centre principal point in `P`, puts exactly `(0, 0, −1, 0)` in `P`'s
   w row under any positive input scale, and throws on a reflection, a bad
   depth row, a non-finite and an orthographic input.
10. On the 18 `mainMatrix` captures in `mainMatrix.fixtures.json` (MapLibre
   6.10.0; pitch 0°–85°, four bearings, with and without panel padding), each
   times `mercatorFrame` at its view's centre, `decomposeCamera` round-trips
   with relative error < 1e-12 and `det V = 1`.
11. After `onAdd`, the renderer's drawing-buffer size equals the canvas's
   `width` and `height`. After the canvas changes and the map fires `resize`,
   the sizes are equal again. `setSize` is called with `updateStyle = false`,
   never when the sizes already match, never for a zero-size canvas, and never
   from `pass`. A context whose drawing buffer is smaller than its canvas
   leaves `canvas.width` and `canvas.height` as they were. `setPixelRatio` is
   never called.

## Out of scope

- Sharing one renderer between the five layers. Each still owns its own,
  because their render targets, state and lifetimes differ.
- The layers' own passes, shaders and render targets.
- Context-loss recovery beyond what `onAdd` already does on a new context.
