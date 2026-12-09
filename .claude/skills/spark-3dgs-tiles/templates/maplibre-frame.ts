/**
 * The MapLibre-specific pieces of references/integration-maplibre.md: split
 * the custom layer's camera into the perspective + rigid view Spark needs
 * (step 1), stretch each axis of a capture to the map's metres (step 3), and
 * keep three's renderer at the map canvas's size (step 6).
 * `decomposeCamera`, `trueMetreAxes` and `fitRendererToCanvas` are
 * unit-tested; `makeStretch` needs Spark's `dyno` and is only type-checked.
 */
import * as THREE from "three";
import type { GsplatModifier } from "@sparkjsdev/spark";

type Dyno = typeof import("@sparkjsdev/spark").dyno;

/** A perspective camera split into its two halves. See `decomposeCamera`. */
export interface DecomposedCamera {
  /** Perspective; its `w` row is exactly (0, 0, −1, 0). */
  projection: THREE.Matrix4;
  /** Rigid: a rotation (det +1) and a translation. */
  view: THREE.Matrix4;
}

/** How far the depth row may stray from the view's z axis, relative to it. */
const DEPTH_ROW_TOLERANCE = 1e-9;

/**
 * Split a clip-from-local matrix (MapLibre's `defaultProjectionData.mainMatrix`
 * times the layer's model matrix) into a perspective projection and a rigid
 * view, with `P · V` equal to the input times one positive scale. Throws when
 * the input is not a perspective camera of that form (orthographic, a
 * reflection, a skewed depth row, non-finite).
 */
export function decomposeCamera(clipFromLocal: THREE.Matrix4): DecomposedCamera {
  const e = clipFromLocal.elements;
  if (!e.every(Number.isFinite)) throw new Error("decomposeCamera: the matrix is not finite");
  // Rows of the column-major matrix.
  const row = (i: number) => [e[i], e[i + 4], e[i + 8], e[i + 12]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const wLen = Math.hypot(e[3], e[7], e[11]);
  if (!(wLen > 0)) throw new Error("decomposeCamera: no perspective w row");
  // A positive scale keeps w's sign, so what was in front stays in front.
  const [r0, r1, r2, r3] = [0, 1, 2, 3].map((i) => row(i).map((v) => v / wLen));

  // The camera looks down −z, so the view's z row is minus the w row.
  const z = r3.map((v) => -v);
  const cy = dot(r1, z);
  const yRaw = [0, 1, 2].map((i) => r1[i] - cy * z[i]);
  const fy = Math.hypot(...yRaw);
  const y = yRaw.map((v) => v / fy);
  const cx = dot(r0, z);
  const skew = dot(r0, y);
  const xRaw = [0, 1, 2].map((i) => r0[i] - cx * z[i] - skew * y[i]);
  const fx = Math.hypot(...xRaw);
  const x = xRaw.map((v) => v / fx);
  if (!(fx > 0 && fy > 0)) throw new Error("decomposeCamera: degenerate projection");

  const det = dot([x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], z);
  if (det < 0) throw new Error("decomposeCamera: the frame is a reflection (det V < 0)");

  // Depth: (0, 0, A, B) in view space must reproduce the z row.
  const a = dot(r2, z);
  const off = Math.hypot(...[0, 1, 2].map((i) => r2[i] - a * z[i]));
  if (off > DEPTH_ROW_TOLERANCE * Math.abs(a)) throw new Error("decomposeCamera: the depth row is not a perspective depth");

  const tz = z[3];
  const ty = (r1[3] - cy * tz) / fy;
  const tx = (r0[3] - skew * ty - cx * tz) / fx;
  const b = r2[3] - a * tz;

  // `set` takes rows.
  const projection = new THREE.Matrix4().set(fx, skew, cx, 0, 0, fy, cy, 0, 0, 0, a, b, 0, 0, -1, 0);
  const view = new THREE.Matrix4().set(x[0], x[1], x[2], tx, y[0], y[1], y[2], ty, z[0], z[1], z[2], tz, 0, 0, 0, 1);
  return { projection, view };
}

/** MapLibre's sphere radius, and WGS 84's semi-major axis and e² = f·(2 − f). */
const MAP_SPHERE_R_M = 6_371_008.8;
const WGS84_A_M = 6_378_137;
const WGS84_E2 = (1 / 298.257223563) * (2 - 1 / 298.257223563);

/** The map's metres per true metre, east–west and north–south. */
export interface MetreAxes {
  east: number;
  north: number;
}

/**
 * The map's metres per true (WGS 84) metre at a latitude: R / N(φ) east and
 * R / M(φ) north, N the prime-vertical and M the meridian radius, R the map's
 * sphere. East is always under 1; north is over 1 below ~48°.
 */
export function trueMetreAxes(lat: number): MetreAxes {
  const w = 1 - WGS84_E2 * Math.sin((lat * Math.PI) / 180) ** 2;
  const n = WGS84_A_M / Math.sqrt(w);
  const m = (WGS84_A_M * (1 - WGS84_E2)) / w ** 1.5;
  return { east: MAP_SPHERE_R_M / n, north: MAP_SPHERE_R_M / m };
}

/** A capture's per-axis scale, as a Spark world modifier. */
export interface Stretch {
  modifier: GsplatModifier;
  /** The capture's origin in the layer's frame: what the stretch is about. */
  setOrigin(origin: THREE.Vector3): void;
}

/**
 * Moves each splat's centre to `o + diag(east, north, 1)·(c − o)` in world
 * space, `o` the capture's origin. Spark reduces a mesh's matrix to one uniform
 * scale, so the per-axis part cannot ride in `mesh.matrix`. Splat shapes are
 * left as they are: a 0.4 % stretch of a Gaussian is invisible.
 *
 * Usage: `new SplatMesh({ url, paged: true, worldModifier: s.modifier })`; after
 * placing the mesh, `s.setOrigin(mesh.position); mesh.updateVersion()`.
 */
export function makeStretch(dyno: Dyno, axes: MetreAxes): Stretch {
  const origin = new dyno.DynoVec3({ value: new THREE.Vector3() });
  const scale = new dyno.DynoVec3({ value: new THREE.Vector3(axes.east, axes.north, 1) });
  const modifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
    if (!gsplat) throw new Error("stretch: no gsplat");
    const { center } = dyno.splitGsplat(gsplat).outputs;
    const moved = dyno.add(origin, dyno.mul(scale, dyno.sub(center, origin)));
    return { gsplat: dyno.combineGsplat({ gsplat, center: moved }) };
  });
  return { modifier, setOrigin: (o) => origin.value.copy(o) };
}

/**
 * Match a renderer that shares MapLibre's GL context to the canvas's size
 * (`canvas.width × canvas.height`, pixel ratio 1). Returns whether it resized;
 * a zero-size canvas and a size that already matches are left alone. When to
 * call it, and why the canvas and not the drawing buffer:
 * references/integration-maplibre.md, step 6.
 */
export function fitRendererToCanvas(
  renderer: Pick<THREE.WebGLRenderer, "getDrawingBufferSize" | "setSize">,
  canvas: { width: number; height: number },
): boolean {
  const { width: w, height: h } = canvas;
  if (!(w > 0 && h > 0)) return false;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (size.x === w && size.y === h) return false;
  renderer.setSize(w, h, false);
  return true;
}
