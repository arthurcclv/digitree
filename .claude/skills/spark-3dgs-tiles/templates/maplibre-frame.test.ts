import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import { decomposeCamera, fitRendererToCanvas, trueMetreAxes } from "./maplibre-frame";

/** max |P·V − s·C| / max |s·C|, with s the positive scale that matches w rows. */
function roundTrip(input: THREE.Matrix4): number {
  const { projection, view } = decomposeCamera(input);
  const pv = projection.clone().multiply(view).elements;
  const e = input.elements;
  const s = 1 / Math.hypot(e[3], e[7], e[11]);
  let err = 0;
  let size = 0;
  for (let i = 0; i < 16; i++) {
    err = Math.max(err, Math.abs(pv[i] - s * e[i]));
    size = Math.max(size, Math.abs(s * e[i]));
  }
  return err / size;
}

/** An off-centre perspective times a rigid view, both known. */
function synthetic(cx = 0, cy = 0) {
  const projection = new THREE.Matrix4().makePerspective(-1 + cx, 1 + cx, 0.6 + cy, -0.6 + cy, 0.5, 5000);
  const view = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.9, -0.3, 2.1)).setPosition(120, -40, 300);
  return { projection, view, clip: projection.clone().multiply(view) };
}

describe("decomposeCamera", () => {
  test("recovers a known perspective and view", () => {
    const { projection, view, clip } = synthetic();
    const got = decomposeCamera(clip);
    got.projection.elements.forEach((v, i) => expect(v).toBeCloseTo(projection.elements[i], 9));
    got.view.elements.forEach((v, i) => expect(v).toBeCloseTo(view.elements[i], 9));
  });

  test("keeps an off-centre principal point (MapLibre padding) in the projection", () => {
    const { clip } = synthetic(0.3, -0.15);
    const { projection, view } = decomposeCamera(clip);
    expect(roundTrip(clip)).toBeLessThan(1e-12);
    expect(new THREE.Matrix3().setFromMatrix4(view).determinant()).toBeCloseTo(1, 12);
    expect(projection.elements[8]).toBeCloseTo(0.3, 12);
  });

  test("survives a large positive scale (a Mercator model matrix), w row exactly (0, 0, −1, 0)", () => {
    const { clip } = synthetic();
    const big = clip.clone().multiplyScalar(3.7e8);
    expect(roundTrip(big)).toBeLessThan(1e-12);
    const e = decomposeCamera(big).projection.elements;
    expect([e[3], e[7], e[11], e[15]]).toEqual([0, 0, -1, 0]);
  });

  test("the projection feeds a PerspectiveCamera's pixel limit (elements[5] > 0)", () => {
    expect(decomposeCamera(synthetic().clip).projection.elements[5]).toBeGreaterThan(0);
  });

  test("throws on a reflection", () => {
    const { clip } = synthetic();
    expect(() => decomposeCamera(clip.multiply(new THREE.Matrix4().makeScale(1, -1, 1)))).toThrow(/reflection/);
  });

  test("throws on a depth row that is not a perspective depth", () => {
    const { clip } = synthetic();
    clip.elements[2] += 0.5;
    expect(() => decomposeCamera(clip)).toThrow(/depth row/);
  });

  test("throws on a non-finite or orthographic input", () => {
    expect(() => decomposeCamera(new THREE.Matrix4().set(NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1))).toThrow(
      /not finite/,
    );
    expect(() => decomposeCamera(new THREE.Matrix4().makeOrthographic(-1, 1, 1, -1, 0.1, 10))).toThrow(/w row/);
  });
});

describe("trueMetreAxes", () => {
  // Reference values computed in double precision from WGS 84's a, f and R = 6 371 008.8.
  test.each([
    [0, 0.9988824009267909, 1.0056143656137544],
    [25.04, 0.998283271388187, 1.0038059486253645],
    [60, 0.9963716586027896, 0.9980504194896022],
  ])("at %d° is %d east, %d north", (lat, east, north) => {
    const axes = trueMetreAxes(lat);
    expect(Math.abs(axes.east - east)).toBeLessThan(1e-9);
    expect(Math.abs(axes.north - north)).toBeLessThan(1e-9);
  });

  test("east is under 1 and under north, at every latitude", () => {
    for (let lat = -89; lat <= 89; lat += 1) {
      const { east, north } = trueMetreAxes(lat);
      expect(east).toBeLessThan(1);
      expect(east).toBeLessThan(north);
    }
  });
});

/**
 * A renderer that behaves like three's at pixel ratio 1: `setSize` stores the
 * size and always writes it to the canvas.
 */
function fakeRenderer(canvas: { width: number; height: number }, stored: [number, number]) {
  let [sw, sh] = stored;
  const setSize = vi.fn((w: number, h: number, _updateStyle?: boolean) => {
    [sw, sh] = [w, h];
    canvas.width = w;
    canvas.height = h;
  });
  const getDrawingBufferSize = (target: THREE.Vector2) => target.set(sw, sh);
  return { renderer: { setSize, getDrawingBufferSize }, setSize };
}

describe("fitRendererToCanvas", () => {
  test("a renderer made before a DPR 2 resize takes the canvas's size, updateStyle false", () => {
    const canvas = { width: 2232, height: 1572 };
    const { renderer, setSize } = fakeRenderer(canvas, [1116, 842]);
    expect(fitRendererToCanvas(renderer, canvas)).toBe(true);
    expect(setSize).toHaveBeenCalledExactlyOnceWith(2232, 1572, false);
    expect(renderer.getDrawingBufferSize(new THREE.Vector2()).toArray()).toEqual([2232, 1572]);
    expect(canvas).toEqual({ width: 2232, height: 1572 });
  });

  test("leaves a renderer that already matches alone", () => {
    const canvas = { width: 800, height: 600 };
    const { renderer, setSize } = fakeRenderer(canvas, [800, 600]);
    expect(fitRendererToCanvas(renderer, canvas)).toBe(false);
    expect(setSize).not.toHaveBeenCalled();
  });

  test.each([
    [0, 600],
    [800, 0],
    [0, 0],
  ])("leaves a %d × %d canvas alone", (width, height) => {
    const canvas = { width, height };
    const { renderer, setSize } = fakeRenderer(canvas, [800, 600]);
    expect(fitRendererToCanvas(renderer, canvas)).toBe(false);
    expect(setSize).not.toHaveBeenCalled();
  });

  test("follows a later resize", () => {
    const canvas = { width: 1000, height: 700 };
    const { renderer, setSize } = fakeRenderer(canvas, [1000, 700]);
    canvas.width = 1400;
    canvas.height = 900;
    expect(fitRendererToCanvas(renderer, canvas)).toBe(true);
    expect(setSize).toHaveBeenLastCalledWith(1400, 900, false);
  });
});
