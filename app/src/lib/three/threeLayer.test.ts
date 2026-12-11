import { describe, expect, test, vi } from "vitest";
import * as THREE from "three";
import type { CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { mercatorFrame, PREMULTIPLIED_OVER, projection, ThreeLayer } from "./index";

/** The map events the base listens for. */
type MapEvent = "idle" | "moveend" | "resize";

/** The part of a map the base touches: its event handlers and the canvas. */
function fakeMap() {
  const handlers: Record<MapEvent, Set<() => void>> = {
    idle: new Set(),
    moveend: new Set(),
    resize: new Set(),
  };
  const map = {
    on: (event: string, fn: () => void) => {
      handlers[event as MapEvent]?.add(fn);
      return map;
    },
    off: (event: string, fn: () => void) => {
      handlers[event as MapEvent]?.delete(fn);
      return map;
    },
    getCanvas: () => ({}) as HTMLCanvasElement,
    triggerRepaint: () => {},
  };
  return {
    map: map as unknown as MapLibreMap,
    ...handlers,
    fire: (event: MapEvent) => [...handlers[event]].forEach((fn) => fn()),
  };
}

/** A width and height, in device pixels. */
type Size = { w: number; h: number };

/**
 * A renderer with nothing behind it: no WebGL in the tests. Like three's, it
 * starts at the size it is made at, its drawing-buffer size is its size times
 * its pixel ratio, and `setSize` writes the canvas's backing size.
 */
function fakeRenderer(
  log: string[],
  initialCanvasSize: Size = { w: 0, h: 0 },
  canvas: { width: number; height: number } = { width: 0, height: 0 },
) {
  const size = { ...initialCanvasSize };
  return {
    size,
    resetState: () => log.push("reset"),
    dispose: vi.fn(),
    getPixelRatio: () => 1,
    // Would shrink MapLibre's canvas: the base must never call it.
    setPixelRatio: vi.fn(),
    getDrawingBufferSize: (target: THREE.Vector2) => target.set(size.w, size.h),
    setSize: vi.fn((w: number, h: number) => {
      log.push("setSize");
      size.w = w;
      size.h = h;
      canvas.width = w;
      canvas.height = h;
    }),
  } as unknown as THREE.WebGLRenderer & {
    size: Size;
    dispose: ReturnType<typeof vi.fn>;
    setSize: ReturnType<typeof vi.fn>;
    setPixelRatio: ReturnType<typeof vi.fn>;
  };
}

/**
 * A context whose canvas a test may resize. Its drawing buffer is the
 * canvas's size unless a test gives a smaller one, as a browser short of
 * memory would.
 */
const gl = (w = 0, h = 0, buffer: Size = { w, h }) =>
  ({
    canvas: { width: w, height: h },
    drawingBufferWidth: buffer.w,
    drawingBufferHeight: buffer.h,
  }) as unknown as WebGL2RenderingContext;

/** Resize a fake context's canvas and its drawing buffer, as MapLibre would before `resize`. */
const resizeCanvas = (ctx: WebGL2RenderingContext, w: number, h: number) => {
  Object.assign(ctx.canvas, { width: w, height: h });
  Object.assign(ctx, { drawingBufferWidth: w, drawingBufferHeight: h });
};
const settle = () => new Promise((r) => setTimeout(r, 0));

class Probe extends ThreeLayer {
  readonly id = "probe";
  readonly log: string[] = [];
  readonly made: ReturnType<typeof fakeRenderer>[] = [];
  /** The canvas size three would read when the renderer is made. */
  initialCanvasSize: Size = { w: 0, h: 0 };
  contexts = 0;
  attaches = 0;
  settles = 0;
  moves = 0;
  protected createRenderer(_map: MapLibreMap, gl: WebGL2RenderingContext): THREE.WebGLRenderer {
    const r = fakeRenderer(this.log, this.initialCanvasSize, gl.canvas as HTMLCanvasElement);
    this.made.push(r);
    return r;
  }
  protected contextChanged(): void {
    this.contexts++;
  }
  protected attached(): void {
    this.attaches++;
  }
  protected viewSettled(): void {
    this.settles++;
  }
  protected viewMoved(): void {
    this.moves++;
  }
  render(): void {}
  /** `pass`, from outside. */
  run(fn: () => void): void {
    this.pass(() => {
      this.log.push("draw");
      fn();
    });
  }
}

/** A layer with nothing to do when the view settles. */
class Quiet extends ThreeLayer {
  readonly id = "quiet";
  protected createRenderer(): THREE.WebGLRenderer {
    return fakeRenderer([]);
  }
  render(): void {}
}

describe("ThreeLayer lifecycle", () => {
  test("keeps its renderer for the same context, and rebuilds it for a new one", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    const ctx = gl();
    layer.onAdd(map, ctx);
    layer.onRemove();
    layer.onAdd(map, ctx);
    expect(layer.made).toHaveLength(1);
    expect(layer.contexts).toBe(1);
    expect(layer.attaches).toBe(2);
    layer.onAdd(map, gl());
    expect(layer.made).toHaveLength(2);
    expect(layer.made[0].dispose).toHaveBeenCalledOnce();
    expect(layer.contexts).toBe(2);
  });

  test("onRemove keeps the renderer and stops listening for idle, moveend and resize", () => {
    const { map, idle, moveend, resize } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    expect(idle.size).toBe(1);
    expect(moveend.size).toBe(1);
    expect(resize.size).toBe(1);
    layer.onRemove();
    expect(idle.size).toBe(0);
    expect(moveend.size).toBe(0);
    expect(resize.size).toBe(0);
    expect(layer.made[0].dispose).not.toHaveBeenCalled();
  });

  test("a burst of idle settles the view once", async () => {
    const { map, fire } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    fire("idle");
    fire("idle");
    fire("idle");
    await settle();
    expect(layer.settles).toBe(1);
    fire("idle");
    await settle();
    expect(layer.settles).toBe(2);
  });

  test("each moveend calls viewMoved once, at once", () => {
    const { map, fire } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    fire("moveend");
    expect(layer.moves).toBe(1);
    fire("moveend");
    expect(layer.moves).toBe(2);
    expect(layer.settles).toBe(0);
  });

  test("a layer without viewSettled or viewMoved never listens for idle or moveend", () => {
    const { map, idle, moveend } = fakeMap();
    new Quiet().onAdd(map, gl());
    expect(idle.size).toBe(0);
    expect(moveend.size).toBe(0);
  });

  test("dispose frees the renderer", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    layer.dispose();
    expect(layer.made[0].dispose).toHaveBeenCalledOnce();
  });
});

describe("renderer size", () => {
  test("onAdd matches a renderer made at a stale size to the canvas", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    // Made when the canvas was 1116 × 842; it is now 2232 × 1572 (DPR 2).
    layer.initialCanvasSize = { w: 1116, h: 842 };
    layer.onAdd(map, gl(2232, 1572));
    const r = layer.made[0];
    expect(r.size).toEqual({ w: 2232, h: 1572 });
    // Never the canvas's style: MapLibre owns it.
    expect(r.setSize).toHaveBeenCalledWith(2232, 1572, false);
  });

  test("a resize matches it again, and only a change calls setSize", () => {
    const { map, fire } = fakeMap();
    const layer = new Probe();
    const ctx = gl(800, 600);
    layer.initialCanvasSize = { w: 800, h: 600 };
    layer.onAdd(map, ctx);
    const r = layer.made[0];
    // Already equal: setSize would clear MapLibre's buffer for nothing.
    expect(r.setSize).not.toHaveBeenCalled();
    resizeCanvas(ctx, 1600, 1200);
    fire("resize");
    expect(r.size).toEqual({ w: 1600, h: 1200 });
    expect(r.setSize).toHaveBeenLastCalledWith(1600, 1200, false);
    fire("resize");
    expect(r.setSize).toHaveBeenCalledOnce();
    expect(r.setPixelRatio).not.toHaveBeenCalled();
  });

  test("a drawing buffer smaller than its canvas leaves the canvas as it was", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    layer.initialCanvasSize = { w: 1116, h: 842 };
    // The browser could only allocate 4096 × 3072 of an 8192 × 6144 canvas.
    const ctx = gl(8192, 6144, { w: 4096, h: 3072 });
    layer.onAdd(map, ctx);
    expect(ctx.canvas).toEqual({ width: 8192, height: 6144 });
    expect(layer.made[0].size).toEqual({ w: 8192, h: 6144 });
  });

  test("a zero-size canvas is left alone", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    layer.initialCanvasSize = { w: 300, h: 150 };
    layer.onAdd(map, gl(0, 0));
    expect(layer.made[0].setSize).not.toHaveBeenCalled();
  });

  test("a resize to a zero-size canvas is left alone", () => {
    const { map, fire } = fakeMap();
    const layer = new Probe();
    const ctx = gl(800, 600);
    layer.initialCanvasSize = { w: 800, h: 600 };
    layer.onAdd(map, ctx);
    // The container was hidden.
    resizeCanvas(ctx, 0, 0);
    fire("resize");
    const r = layer.made[0];
    expect(r.setSize).not.toHaveBeenCalled();
    expect(r.size).toEqual({ w: 800, h: 600 });
  });

  test("pass never resizes", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    const ctx = gl(800, 600);
    layer.onAdd(map, ctx);
    layer.log.length = 0;
    resizeCanvas(ctx, 1600, 1200);
    layer.run(() => {});
    expect(layer.log).toEqual(["reset", "draw", "reset"]);
  });
});

describe("pass", () => {
  test("resets state before and after the work", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    layer.run(() => {});
    expect(layer.log).toEqual(["reset", "draw", "reset"]);
  });

  test("resets after even when the work throws", () => {
    const { map } = fakeMap();
    const layer = new Probe();
    layer.onAdd(map, gl());
    expect(() =>
      layer.run(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(layer.log).toEqual(["reset", "draw", "reset"]);
  });

  test("does nothing without a renderer", () => {
    const layer = new Probe();
    layer.run(() => {});
    expect(layer.log).toEqual([]);
  });
});

describe("projection", () => {
  test("follows mainMatrix, never modelViewProjectionMatrix", () => {
    const main = new THREE.Matrix4().makeScale(2, 3, 4);
    const args = {
      defaultProjectionData: { mainMatrix: main.toArray() },
      modelViewProjectionMatrix: new THREE.Matrix4().makeTranslation(9, 9, 9).toArray(),
    } as unknown as CustomRenderMethodInput;
    const model = new THREE.Matrix4().makeTranslation(1, 0, 0);
    expect(projection(args, model).toArray()).toEqual(main.clone().multiply(model).toArray());
  });
});

describe("mercatorFrame", () => {
  test("maps local metres onto Mercator, y flipped", () => {
    const origin = { x: 0.8, y: 0.4, z: 0.01 };
    const metre = 1e-7;
    const p = new THREE.Vector3(10, 20, 30).applyMatrix4(mercatorFrame(origin, metre));
    expect(p.x).toBeCloseTo(0.8 + 10 * metre, 12);
    expect(p.y).toBeCloseTo(0.4 - 20 * metre, 12);
    expect(p.z).toBeCloseTo(0.01 + 30 * metre, 12);
    expect(new THREE.Vector3().applyMatrix4(mercatorFrame({ x: 1, y: 2 }, metre)).z).toBe(0);
  });
});

describe("PREMULTIPLIED_OVER", () => {
  test("composites premultiplied colour the way MapLibre blends", () => {
    expect(PREMULTIPLIED_OVER).toEqual({
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  });
});
