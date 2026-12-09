import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { getExternalNativePaintBridge } from "@geolibre/core";
import { createGraph } from "../../lib/dag";
import { fakeMap } from "../../lib/mount/fakeMap";
import { decomposeCamera, mercatorFrame, projection, ThreeLayer } from "../../lib/three";
import { frameAt, lngLatToMercator, metreInMercator, planTiles, tileKey, trueMetreAxes, type TileId, type TileSource } from "../../lib/tiles";
import fixtures from "../../lib/three/mainMatrix.fixtures.json";
import {
  SPARK_CONE_FOVEATE,
  SPARK_SORT_RADIAL,
  SPLAT_FETCH_HALF_M,
  SPLAT_KEEP_M,
  SPLAT_LAYER_ID,
  SPLAT_LOAD_CONCURRENCY,
  SPLAT_DESKTOP_BUDGET_SCALE,
  SPLAT_LOD_FETCHERS,
  SPLAT_MAX_CAPTURES,
  SPLAT_NATIVE_LAYER_ID,
  SPLAT_REBASE_M,
  SPLAT_QUEUE_GRACE_MS,
  SPLAT_REQUESTED_HOLD_MS,
} from "./constants";
import { DEFAULT_SPLAT_SETTINGS, type SplatSettings } from "./index";
import { mountSplat } from "./mount";
import { splatRecord } from "./records";
import type { Splat, SplatSource } from "./schema";
import type { Residency } from "./residency";
import { ThreeSplatLayer, type SplatLayerDeps } from "./splatLayer";
import type { SplatStatus } from "./state";

const SOURCE: SplatSource = {
  tiles: "/tiles/splats/{z}/{x}/{y}",
  sourceLayer: "splats",
  files: "/files/3dgs/",
  lodFiles: "/files/3dgs-lod/",
  attribution: "",
  name: "",
  sharedGroundZ: 10,
  captureSizeM: 100,
};
const SHOWN: SplatSettings = { ...DEFAULT_SPLAT_SETTINGS, visible: true };

const splat = (id: string, lng: number, lat: number): Splat => ({
  id,
  file: `${id}.ply`,
  lngLat: [lng, lat],
  groundZ: 0,
  headingDeg: 0,
  scale: 1,
  bytes: 1,
  scans: [`${id}-scan`],
});

/**
 * Spark's dyno, evaluated on the CPU: a block runs its construct on plain
 * values, so a world modifier can be applied to a point in a test.
 */
type V3 = THREE.Vector3 | { value: THREE.Vector3 };
const v3 = (v: V3) => (v instanceof THREE.Vector3 ? v : v.value);
const fakeDyno = {
  Gsplat: { type: "Gsplat" },
  DynoVec3: class {
    value: THREE.Vector3;
    constructor({ value }: { value: THREE.Vector3 }) {
      this.value = value;
    }
  },
  dynoBlock: (_in: unknown, _out: unknown, construct: (i: { gsplat: { center: THREE.Vector3 } }) => unknown) => ({
    apply: (inputs: { gsplat: { center: THREE.Vector3 } }) => construct(inputs),
  }),
  splitGsplat: (g: { center: THREE.Vector3 }) => ({ outputs: { center: g.center } }),
  combineGsplat: ({ gsplat, center }: { gsplat: object; center: THREE.Vector3 }) => ({ ...gsplat, center }),
  add: (a: V3, b: V3) => v3(a).clone().add(v3(b)),
  sub: (a: V3, b: V3) => v3(a).clone().sub(v3(b)),
  mul: (a: V3, b: V3) => v3(a).clone().multiply(v3(b)),
};

interface FakeModifier {
  apply: (i: { gsplat: { center: THREE.Vector3 } }) => { gsplat: { center: THREE.Vector3 } };
}

/** A world point through a mesh's world modifier, as Spark's generator does. */
const modified = (mesh: THREE.Object3D, p: THREE.Vector3) =>
  (mesh as unknown as { worldModifier: FakeModifier }).worldModifier.apply({ gsplat: { center: p } }).gsplat.center;

/** Spark, stubbed: meshes resolve or reject by URL, and nothing touches GL. */
function fakeSpark({
  failing = [],
  mobile = false,
  mobilePages = 128,
}: { failing?: string[]; mobile?: boolean; mobilePages?: number } = {}) {
  const urls: string[] = [];
  const meshOptions: Record<string, unknown>[] = [];
  const rendererOptions: Record<string, unknown>[] = [];
  const resolvers: { url: string; resolve: () => void }[] = [];
  const meshes: { url: string; dispose: () => void }[] = [];
  class SplatMesh extends THREE.Object3D {
    opacity = 1;
    initialized: Promise<SplatMesh>;
    dispose = vi.fn();
    updateVersion = vi.fn();
    worldModifier: unknown;
    constructor(options: { url: string; worldModifier?: unknown }) {
      super();
      const { url } = options;
      urls.push(url);
      meshes.push({ url, dispose: this.dispose });
      meshOptions.push(options);
      this.worldModifier = options.worldModifier;
      this.initialized = new Promise((resolve, reject) =>
        resolvers.push({
          url,
          resolve: () => (failing.some((f) => url.endsWith(f)) ? reject(new Error(`HTTP 404 ${url}`)) : resolve(this)),
        }),
      );
    }
  }
  class SparkRenderer extends THREE.Object3D {
    dispose = vi.fn();
    lodSplatCount: number | undefined;
    lodSplatScale: number;
    sortRadial: boolean;
    coneFoveate: number;
    // Spark's own initial values for its re-sort and re-LoD triggers.
    sortedCenter = new THREE.Vector3().setScalar(Number.NEGATIVE_INFINITY);
    lodDirty = false;
    /** Spark's pool: what was passed, or its platform default (256 pages on desktop). */
    maxPagedSplats: number;
    /** What it was made with. */
    options: Record<string, unknown>;
    /** Spark makes its pager at the first LoD update; a test sets one. */
    pager: FakePager | undefined;
    /** Set when a traversal starts, copied to `currentLod` when it ends. */
    lastLod: object | undefined;
    currentLod: object | undefined;
    constructor(options: {
      lodSplatCount?: number;
      lodSplatScale?: number;
      sortRadial?: boolean;
      coneFoveate?: number;
      maxPagedSplats?: number;
    }) {
      super();
      rendererOptions.push(options);
      this.options = options;
      this.maxPagedSplats = options.maxPagedSplats ?? (mobile ? mobilePages : 256) * 65_536;
      this.lodSplatCount = options.lodSplatCount;
      this.lodSplatScale = options.lodSplatScale ?? 1;
      this.sortRadial = options.sortRadial ?? SPARK_SORT_RADIAL;
      this.coneFoveate = options.coneFoveate ?? SPARK_CONE_FOVEATE;
    }
    defaultSplatTarget() {
      return 2_500_000;
    }
  }
  return {
    module: { SplatMesh, SparkRenderer, dyno: fakeDyno, isMobile: () => mobile } as unknown as typeof import("@sparkjsdev/spark"),
    urls,
    meshOptions,
    rendererOptions,
    /** Every mesh made, with its URL, in the order made. */
    meshes,
    /** Finish the oldest pending load. */
    finishNext: async () => {
      resolvers.shift()?.resolve();
      await new Promise((r) => setTimeout(r, 0));
    },
    /** Finish the pending load whose URL ends with `suffix`, whatever its turn. */
    finish: async (suffix: string) => {
      const at = resolvers.findIndex((r) => r.url.endsWith(suffix));
      resolvers.splice(at, 1)[0].resolve();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

/** Spark's pager, as far as the layer reads it (*Loading indicator*). */
interface FakePager {
  maxPages: number;
  fetchPriority: { splats: object; chunk: number }[];
  getSplatsChunk(splats: object, chunk: number): { page: number; lru: number } | undefined;
  /** What `isFetching` and `hasQueued` answer; a test flips them. */
  fetching: boolean;
  queued: boolean;
  isFetching(): boolean;
  hasQueued(): boolean;
}

/** A pager that wants `wanted` chunks of one capture and holds those in `held`. */
function fakePager(wanted: number, maxPages: number, held: Set<number>): FakePager {
  const splats = {};
  return {
    maxPages,
    fetchPriority: Array.from({ length: wanted }, (_, chunk) => ({ splats, chunk })),
    getSplatsChunk: (_s, chunk) => (held.has(chunk) ? { page: chunk, lru: 0 } : undefined),
    fetching: false,
    queued: false,
    isFetching() {
      return this.fetching;
    },
    hasQueued() {
      return this.queued;
    },
  };
}

/** A layer that never makes WebGL. It keeps the camera of the last draw. */
class TestSplatLayer extends ThreeSplatLayer {
  drawn: { scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null = null;
  protected createRenderer(): THREE.WebGLRenderer {
    return {
      dispose() {},
      resetState() {},
      render: (scene: THREE.Scene, camera: THREE.PerspectiveCamera) => (this.drawn = { scene, camera }),
    } as unknown as THREE.WebGLRenderer;
  }
}

/** Tiles decoded from a table instead of MVT, and a fetch that counts. */
function deps(byTile: Record<string, Splat[]>, spark = fakeSpark()) {
  const fetched: string[] = [];
  const importSpark = vi.fn(async () => spark.module);
  const d: Partial<SplatLayerDeps> = {
    importSpark,
    fetchFn: (async (url: string) => {
      fetched.push(url);
      return new Response(new ArrayBuffer(1));
    }) as typeof fetch,
    footprint: () => [
      [121.538, 25.038],
      [121.54, 25.038],
      [121.54, 25.039],
      [121.538, 25.039],
    ],
    tiles: (): TileSource<Splat> => ({
      location: { tiles: SOURCE.tiles },
      decode: (_buf: ArrayBuffer, t: TileId) => byTile[tileKey(t)] ?? [],
    }),
  };
  return { d, fetched, importSpark, spark };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

type FakeMesh = THREE.Object3D & { opacity: number; dispose: () => void };

/** The layer's loaded meshes, by capture id, through its `Residency`. */
const loadedOf = (layer: ThreeSplatLayer): Map<string, { mesh: FakeMesh }> =>
  new Map((layer as unknown as { residency: Residency<{ mesh: FakeMesh }> }).residency.held().map((h) => [h.splat.id, h.value]));

function attached(zoom = 16, centre = { lng: 121.539, lat: 25.0386 }) {
  const f = fakeMap();
  const map = { ...(f.map as unknown as Record<string, unknown>), getZoom: () => zoom, getCenter: () => centre };
  return { f, map: map as unknown as MapLibreMap };
}

describe("mountSplat", () => {
  // A new member is how a host would push layer-specific state in (a setter);
  // it means changing the factory table in the mount spec first.
  test("exposes exactly its members", () => {
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(Object.keys(m).sort()).toEqual(["dispose", "prepareSync", "probe", "update"]);
    m.dispose();
  });

  test("probe names no tile before any is fetched, and fetches nothing", () => {
    const { d, fetched } = deps({ "14/13723/7014": [splat("a", 121.539, 25.0386)] });
    const m = mountSplat({ map: fakeMap().map, graph: createGraph() }, { splats: SOURCE }, SHOWN, {}, d);
    expect(m.probe(121.539, 25.0386)).toBeNull();
    expect(fetched).toEqual([]);
    m.dispose();
  });

  test("probe names the known capture under a point, and its scans, loaded or not", async () => {
    const spark = fakeSpark();
    const a = { ...splat("a", 121.539, 25.0386), scans: ["kp_04", "kp_01"] };
    const { d } = deps({ "14/13723/7014": [a] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    // Known and loading, not yet loaded.
    expect(loadedOf(layer).size).toBe(0);
    // 30 m east of its origin: inside its 100 m square.
    expect(layer.probe(121.539 + 0.0003, 25.0386)).toEqual({ id: "a", scans: ["kp_04", "kp_01"] });
    // 80 m east: outside.
    expect(layer.probe(121.539 + 0.0008, 25.0386)).toBeNull();
    layer.dispose();
  });

  test("syncs the record the builder makes", () => {
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(m.prepareSync()).toEqual([splatRecord(DEFAULT_SPLAT_SETTINGS)]);
    m.update(SHOWN);
    expect(m.prepareSync()[0].visible).toBe(true);
    m.dispose();
  });

  test("adds the custom layer, and re-adds it after a style reset", () => {
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    m.prepareSync();
    f.resetStyle();
    m.prepareSync();
    expect(f.added).toEqual([SPLAT_NATIVE_LAYER_ID, SPLAT_NATIVE_LAYER_ID]);
    m.dispose();
  });

  test("registers the paint bridge on mount and clears it on dispose", () => {
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(getExternalNativePaintBridge(SPLAT_LAYER_ID)).toBeDefined();
    m.dispose();
    expect(getExternalNativePaintBridge(SPLAT_LAYER_ID)).toBeUndefined();
  });

  test("pushes the LoD budget only when it changed", () => {
    const setLod = vi.spyOn(ThreeSplatLayer.prototype, "setLod");
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(setLod).toHaveBeenCalledWith(null, null);
    setLod.mockClear();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, opacity: 0.5, visible: true });
    expect(setLod).not.toHaveBeenCalled();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, lodSplatCount: 1_000_000 });
    expect(setLod).toHaveBeenCalledWith(1_000_000, null);
    m.update({ ...DEFAULT_SPLAT_SETTINGS, lodSplatCount: 1_000_000, lodSplatScale: 0.5 });
    expect(setLod).toHaveBeenLastCalledWith(1_000_000, 0.5);
    m.dispose();
    vi.restoreAllMocks();
  });

  test("pushes snapToGround only when it changed", () => {
    const setSnap = vi.spyOn(ThreeSplatLayer.prototype, "setSnapToGround");
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(setSnap).toHaveBeenCalledWith(true);
    setSnap.mockClear();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, opacity: 0.5, lodSplatScale: 2 });
    expect(setSnap).not.toHaveBeenCalled();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, snapToGround: false });
    expect(setSnap).toHaveBeenCalledWith(false);
    m.dispose();
    vi.restoreAllMocks();
  });

  test("pushes sortRadial and coneFoveate only when each changed", () => {
    const setSort = vi.spyOn(ThreeSplatLayer.prototype, "setSortRadial");
    const setFoveate = vi.spyOn(ThreeSplatLayer.prototype, "setConeFoveate");
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    expect(setSort).toHaveBeenCalledExactlyOnceWith(true);
    expect(setFoveate).toHaveBeenCalledExactlyOnceWith(0.4);
    setSort.mockClear();
    setFoveate.mockClear();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, opacity: 0.5, lodSplatScale: 2, snapToGround: false });
    expect(setSort).not.toHaveBeenCalled();
    expect(setFoveate).not.toHaveBeenCalled();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, sortRadial: false });
    expect(setSort).toHaveBeenCalledExactlyOnceWith(false);
    expect(setFoveate).not.toHaveBeenCalled();
    m.update({ ...DEFAULT_SPLAT_SETTINGS, sortRadial: false, coneFoveate: 1 });
    expect(setSort).toHaveBeenCalledOnce();
    expect(setFoveate).toHaveBeenCalledExactlyOnceWith(1);
    m.dispose();
    vi.restoreAllMocks();
  });

  // `false` is not the layer's own default, so only the push can set it.
  test("pushes an initial snapToGround of false", () => {
    const setSnap = vi.spyOn(ThreeSplatLayer.prototype, "setSnapToGround");
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, {
      ...DEFAULT_SPLAT_SETTINGS,
      snapToGround: false,
    });
    expect(setSnap).toHaveBeenCalledExactlyOnceWith(false);
    m.dispose();
    vi.restoreAllMocks();
  });

  test("pushes the min zoom only when it changed, and visibility only through the bridge", () => {
    const setMinZoom = vi.spyOn(ThreeSplatLayer.prototype, "setMinZoom");
    const setVisibility = vi.spyOn(ThreeSplatLayer.prototype, "setVisibility");
    const f = fakeMap();
    const m = mountSplat({ map: f.map, graph: createGraph() }, { splats: SOURCE }, DEFAULT_SPLAT_SETTINGS);
    setMinZoom.mockClear();
    m.update(SHOWN);
    expect(setMinZoom).not.toHaveBeenCalled();
    expect(setVisibility).not.toHaveBeenCalled();
    m.update({ ...SHOWN, minZoom: 17 });
    expect(setMinZoom).toHaveBeenCalledWith(17);
    getExternalNativePaintBridge(SPLAT_LAYER_ID)!.setVisibility!(true);
    expect(setVisibility).toHaveBeenCalledWith(true);
    m.dispose();
    vi.restoreAllMocks();
  });
});

describe("ThreeSplatLayer", () => {
  // `src/lib/three/specs/spec.md`, invariant 8: no offscreen work, so no prerender.
  test("is a ThreeLayer, without a prerender", () => {
    expect(ThreeSplatLayer.prototype).toBeInstanceOf(ThreeLayer);
    expect("prerender" in ThreeSplatLayer.prototype).toBe(false);
  });

  test("fetches nothing and imports nothing while hidden", async () => {
    const { d, fetched, importSpark } = deps({});
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    await settle();
    expect(fetched).toEqual([]);
    expect(importSpark).not.toHaveBeenCalled();
    layer.dispose();
  });

  test("fetches nothing below the min zoom, even when shown", async () => {
    const { d, fetched } = deps({});
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached(14).map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    expect(fetched).toEqual([]);
    layer.dispose();
  });

  test("does not import Spark when the tiles hold no capture", async () => {
    const { d, fetched, importSpark } = deps({});
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    expect(fetched.length).toBeGreaterThan(0);
    expect(fetched.every((u) => u.startsWith("/tiles/splats/14/"))).toBe(true);
    expect(importSpark).not.toHaveBeenCalled();
    layer.dispose();
  });

  test("loads SPLAT_LOAD_CONCURRENCY captures at once, nearest first, keeps going past a failure, and reports it", async () => {
    expect(SPLAT_LOAD_CONCURRENCY).toBe(3);
    const near = splat("near", 121.5391, 25.0386);
    const broken = splat("broken", 121.5395, 25.0387);
    const mid = splat("mid", 121.5397, 25.0388);
    const far = splat("far", 121.5399, 25.0389);
    const spark = fakeSpark({ failing: ["broken-lod.rad"] });
    // The same capture in two tiles, as a point in a tile's buffer arrives.
    const { d, importSpark } = deps({ "14/13723/7014": [far, mid, near, broken], "14/13724/7014": [near] }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();

    // Three in flight, nearest first; the fourth waits, and Spark is imported once.
    const url = (id: string) => `/files/3dgs-lod/${id}-lod.rad`;
    expect(spark.urls).toEqual([url("near"), url("broken"), url("mid")]);
    expect(importSpark).toHaveBeenCalledOnce();
    expect(statuses.at(-1)).toMatchObject({ state: "loading", loading: ["near", "broken", "mid"] });

    // The failure frees a slot, and the fourth starts.
    await spark.finish("broken-lod.rad");
    expect(spark.urls).toEqual([url("near"), url("broken"), url("mid"), url("far")]);
    await spark.finishNext();
    await spark.finishNext();
    await spark.finishNext();

    const last = statuses.at(-1)!;
    expect(last).toMatchObject({ state: "ready", known: 4, loaded: 3, loading: [] });
    expect(last.errors.map((e) => e.id)).toEqual(["broken"]);
    layer.dispose();
  });

  test("a load that finishes out of order is drawn when it finishes", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386), splat("b", 121.5395, 25.0387)] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finish("b-lod.rad");
    expect([...loadedOf(layer).keys()]).toEqual(["b"]);
    const scene = (layer as unknown as { scene: THREE.Scene }).scene;
    expect(scene.children).toContain(loadedOf(layer).get("b")!.mesh);
    await spark.finish("a-lod.rad");
    expect([...loadedOf(layer).keys()].sort()).toEqual(["a", "b"]);
    layer.dispose();
  });

  // *Which captures load*: planned on `moveend`, and ordered by the current view.
  test("a moveend alone plans the new view, and the capture nearest it loads before those queued for the old one", async () => {
    // A row of captures 5 m apart, eastwards, all in one tile.
    const row = Array.from({ length: 10 }, (_, i) => splat(`c${i}`, 121.5385 + i * 0.00005, 25.0386));
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": row }, spark);
    const view = { centre: { lng: row[0].lngLat[0], lat: 25.0386 } };
    const { f, map } = attached(17.5, view.centre);
    (map as unknown as { getCenter: () => typeof view.centre }).getCenter = () => view.centre;
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    expect(spark.urls).toEqual(["c0", "c1", "c2"].map((id) => `/files/3dgs-lod/${id}-lod.rad`));

    view.centre = { lng: row[9].lngLat[0], lat: 25.0386 };
    for (const fn of f.listeners.get("moveend") ?? []) (fn as () => void)();
    await spark.finishNext();
    expect(spark.urls.at(-1)).toBe("/files/3dgs-lod/c9-lod.rad");
    await spark.finishNext();
    expect(spark.urls.at(-1)).toBe("/files/3dgs-lod/c8-lod.rad");
    layer.dispose();
  });

  // *Changes in revision 15*: so the map still goes idle.
  test("a moveend with nothing new to load requests no frame", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const { f, map } = attached();
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    const repaint = vi.fn();
    (map as unknown as { triggerRepaint: () => void }).triggerRepaint = repaint;
    for (const fn of f.listeners.get("moveend") ?? []) (fn as () => void)();
    await settle();
    expect(repaint).not.toHaveBeenCalled();
    expect(spark.urls).toHaveLength(1);
    layer.dispose();
  });

  test("a moveend while hidden or below the min zoom fetches and imports nothing", async () => {
    for (const { zoom, visible } of [
      { zoom: 16, visible: false },
      { zoom: 14, visible: true },
    ]) {
      const { d, fetched, importSpark } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] });
      const { f, map } = attached(zoom);
      const layer = new TestSplatLayer(SOURCE, d);
      layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
      layer.setVisibility(visible);
      for (const fn of f.listeners.get("moveend") ?? []) (fn as () => void)();
      await settle();
      expect(fetched).toEqual([]);
      expect(importSpark).not.toHaveBeenCalled();
      layer.dispose();
    }
  });

  test("a failed Spark import is retried by a later load", async () => {
    const spark = fakeSpark();
    const a = splat("a", 121.5391, 25.0386);
    const b = splat("b", 121.5395, 25.0387);
    const { d, importSpark } = deps({ "14/13723/7014": [a], "14/13724/7014": [b] }, spark);
    importSpark.mockRejectedValueOnce(new Error("chunk failed"));
    // The second tile answers only when released, after `a` has failed.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const fetchFn = d.fetchFn!;
    d.fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes("/14/13724/7014")) await held;
      return fetchFn(url, init);
    }) as typeof fetch;
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    expect(statuses.at(-1)!.errors.map((e) => e.id)).toEqual(["a"]);

    release();
    await settle();
    await settle();
    await spark.finishNext();
    expect(importSpark).toHaveBeenCalledTimes(2);
    expect([...loadedOf(layer).keys()]).toEqual(["b"]);
    layer.dispose();
  });

  test("applies opacity to every loaded capture, and to one loaded later", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386), splat("b", 121.5395, 25.0387)] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    layer.setOpacity(0.4);
    await spark.finishNext();
    expect([...loadedOf(layer).values()].map((l) => l.mesh.opacity)).toEqual([0.4, 0.4]);
    layer.dispose();
  });

  // *The shared ground* in the spec.
  test("snapToGround re-places every loaded capture, and one loaded later, by z alone", async () => {
    const spark = fakeSpark();
    const a = { ...splat("a", 121.5391, 25.0386), groundZ: 25.2 };
    const b = { ...splat("b", 121.5395, 25.0387), groundZ: 26.1 };
    const { d } = deps({ "14/13723/7014": [a, b] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    const position = (id: string) => new THREE.Vector3().setFromMatrixPosition(loadedOf(layer).get(id)!.mesh.matrix);
    const snapped = position("a");
    // Scale 1, and the anchor's latitude to ~1e-4°: k is 1 to about 1e-6.
    expect(snapped.z).toBeCloseTo(-25.2, 4);

    layer.setSnapToGround(false);
    const shared = position("a");
    expect(shared.z).toBeCloseTo(-SOURCE.sharedGroundZ, 4);
    expect([shared.x, shared.y]).toEqual([snapped.x, snapped.y]);

    await spark.finishNext();
    expect(position("b").z).toBeCloseTo(-SOURCE.sharedGroundZ, 4);

    layer.setSnapToGround(true);
    expect(position("a").z).toBeCloseTo(-25.2, 4);
    expect(position("b").z).toBeCloseTo(-26.1, 4);
    layer.dispose();
  });

  /**
   * One capture, shown and loaded, so Spark's renderer and mesh are made.
   * `before` runs on the layer before it is added, as a setting pushed early.
   */
  async function loadOne(spark: ReturnType<typeof fakeSpark>, before: (layer: TestSplatLayer) => void = () => {}) {
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    before(layer);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    return layer;
  }

  // *Level of detail* in the spec.
  test("draws each capture's paged LoD tree, into a float32 pool of 512 pages, with Spark's cleanup timeout", async () => {
    const spark = fakeSpark();
    const layer = await loadOne(spark);
    expect(spark.meshOptions).toEqual([{ url: "/files/3dgs-lod/a-lod.rad", paged: true, worldModifier: expect.anything() }]);
    expect(spark.rendererOptions).toHaveLength(1);
    expect(spark.rendererOptions[0]).toMatchObject({ enableLod: true, numLodFetchers: SPLAT_LOD_FETCHERS });
    // float32 centres, in twice Spark's desktop pool: 1 GB at 32 B.
    expect(spark.rendererOptions[0]).toMatchObject({ pagedExtSplats: true, maxPagedSplats: 512 * 65_536 });
    // Spark's default: the 3 s after which an unloaded or hidden capture's
    // pages go back to the pool.
    expect(spark.rendererOptions[0]).not.toHaveProperty("lodCleanupTimeoutMs");
    layer.dispose();
  });

  // *Changes in revision 15*: every renderer the layer makes, including one
  // rebuilt on a context change.
  test("a renderer rebuilt on a new context also gets SPLAT_LOD_FETCHERS", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const { map } = attached();
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    layer.onRemove();
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    expect(spark.rendererOptions).toHaveLength(2);
    expect(spark.rendererOptions[1]).toMatchObject({ enableLod: true, numLodFetchers: SPLAT_LOD_FETCHERS });
    layer.dispose();
  });

  // *Level of detail*: halving iOS's 96 pages would leave fewer than the
  // mosaic's 64 root pages, so mobile keeps Spark's pool.
  test("keeps Spark's page pool on mobile, still with float32 centres", async () => {
    const spark = fakeSpark({ mobile: true });
    const layer = await loadOne(spark);
    expect(spark.rendererOptions[0]).toMatchObject({ pagedExtSplats: true });
    expect(spark.rendererOptions[0]).not.toHaveProperty("maxPagedSplats");
    layer.dispose();
  });

  // *Settings*: a budget set before Spark loads is not lost, a later one
  // reaches the live renderer, and `null` is Spark's platform default.
  test("hands the LoD budget to Spark's renderer, before and after it exists", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.setLod(1_500_000, 0.5);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    expect(spark.rendererOptions[0]).toMatchObject({ lodSplatCount: 1_500_000, lodSplatScale: 0.5 });
    const live = (layer as unknown as { sparkRenderer: { lodSplatCount?: number; lodSplatScale: number } }).sparkRenderer;
    layer.setLod(null, 2);
    expect(live.lodSplatCount).toBeUndefined();
    expect(live.lodSplatScale).toBe(2);
    expect(statuses.at(-1)!.platformBudget).toBe(2_500_000);
    layer.dispose();
  });

  // *Settings*, revision 22: `lodSplatScale` `null` is the platform scale.
  test("a null budget scale reaches Spark as 2 on desktop and 1 on mobile, on construction and on setLod", async () => {
    for (const [mobile, scale] of [
      [false, SPLAT_DESKTOP_BUDGET_SCALE],
      [true, 1],
    ] as const) {
      const spark = fakeSpark({ mobile });
      const statuses: SplatStatus[] = [];
      const layer = await loadOne(spark, (l) => {
        l.onStatus = (s) => statuses.push(s);
        l.setLod(null, null);
      });
      expect(spark.rendererOptions[0]).toMatchObject({ lodSplatScale: scale });
      expect(statuses.at(-1)!.platformScale).toBe(scale);
      const live = (layer as unknown as { sparkRenderer: { lodSplatScale: number } }).sparkRenderer;
      layer.setLod(null, 0.75);
      expect(live.lodSplatScale).toBe(0.75);
      layer.setLod(null, null);
      expect(live.lodSplatScale).toBe(scale);
      layer.dispose();
    }
  });

  test("a set budget scale reaches Spark as is on desktop and on mobile, on construction", async () => {
    for (const mobile of [false, true]) {
      const spark = fakeSpark({ mobile });
      const layer = await loadOne(spark, (l) => l.setLod(null, 0.75));
      expect(spark.rendererOptions[0]).toMatchObject({ lodSplatScale: 0.75 });
      layer.dispose();
    }
  });

  test("the platform scale is unknown before Spark has loaded", async () => {
    const statuses: SplatStatus[] = [];
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] });
    // Spark's import never resolves: the capture is found and loading, Spark is not.
    d.importSpark = () => new Promise(() => {});
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    expect(statuses.length).toBeGreaterThan(0);
    for (const s of statuses) expect(s.platformScale).toBeNull();
    layer.dispose();
  });

  // *Loading indicator*: the pager's count reaches the status on `onDirty`
  // and after each render, and only when it changed.
  test("reports the pager's resident and wanted pages on onDirty and render, only when they change", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    // Before Spark has loaded: no count.
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((s) => s.pages === null)).toBe(true);
    await spark.finishNext();
    // Spark loaded, but no pager until its first LoD update: still no count.
    expect(statuses.at(-1)!.pages).toBeNull();

    const live = (layer as unknown as { sparkRenderer: { pager: FakePager | undefined } }).sparkRenderer;
    const onDirty = spark.rendererOptions[0].onDirty as () => void;
    const held = new Set([0]);
    // 10 wanted, a pool of 8: only 8 count.
    live.pager = fakePager(10, 8, held);
    onDirty();
    expect(statuses.at(-1)!.pages).toEqual({ resident: 1, wanted: 8, requested: 10 });

    const reported = statuses.length;
    onDirty();
    expect(statuses).toHaveLength(reported);

    held.add(1).add(2);
    onDirty();
    expect(statuses).toHaveLength(reported + 1);
    expect(statuses.at(-1)!.pages).toEqual({ resident: 3, wanted: 8, requested: 10 });

    // Spark dropped this `onDirty` (still dirty): the next render recounts.
    held.add(3);
    const draw = () =>
      layer.render({} as WebGL2RenderingContext, { defaultProjectionData: { mainMatrix: fixtures.captures[0].mainMatrix } } as never);
    draw();
    expect(statuses.at(-1)!.pages).toEqual({ resident: 4, wanted: 8, requested: 10 });
    const afterDraw = statuses.length;
    draw();
    expect(statuses).toHaveLength(afterDraw);
    layer.dispose();
  });

  /** A layer with one capture loaded and Spark's renderer made, on fake timers from here on. */
  async function withRenderer() {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    vi.useFakeTimers();
    const live = (
      layer as unknown as {
        sparkRenderer: { pager: FakePager | undefined; lodDirty: boolean; lastLod?: object; currentLod?: object };
      }
    ).sparkRenderer;
    const onDirty = spark.rendererOptions[0].onDirty as () => void;
    return { layer, statuses, live, onDirty };
  }

  /** The `onDirty` a fake Spark renderer was made with. */
  const onDirtyOf = (renderer: unknown) =>
    (renderer as { options: { onDirty: () => void } }).options.onDirty;

  // *Loading indicator*, Refining (revision 21): Spark's LoD state reaches the
  // status, and a change in it alone is reported.
  test("reports refining while the pager is pending or a traversal is due or running", async () => {
    const { layer, statuses, live, onDirty } = await withRenderer();
    try {
      // No pager yet: not refining, whatever the renderer says.
      live.lodDirty = true;
      onDirty();
      expect(statuses.every((s) => s.refining === false)).toBe(true);

      // Every page in, a traversal due: refining.
      live.pager = fakePager(4, 8, new Set([0, 1, 2, 3]));
      onDirty();
      expect(statuses.at(-1)).toMatchObject({ pages: { resident: 4, wanted: 4, requested: 4 }, refining: true });
      // Past the hold, so only Spark's own state counts below.
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS);

      // The traversal starts: still refining, and nothing new to report.
      live.lodDirty = false;
      live.lastLod = {};
      const reported = statuses.length;
      onDirty();
      expect(statuses).toHaveLength(reported);

      // It ends: settled, reported with the count unchanged.
      live.currentLod = live.lastLod;
      onDirty();
      expect(statuses).toHaveLength(reported + 1);
      expect(statuses.at(-1)!.refining).toBe(false);

      // The pager takes up work again: refining.
      live.pager.fetching = true;
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
    } finally {
      layer.dispose();
      vi.useRealTimers();
    }
  });

  // *Loading indicator*, The queue's grace: work queued with no fetch in
  // flight counts for SPLAT_QUEUE_GRACE_MS, then not; a fetch, however long.
  test("counts queued work with no fetch in flight as pending for the grace only", async () => {
    const { layer, statuses, live, onDirty } = await withRenderer();
    try {
      live.pager = fakePager(4, 8, new Set([0, 1, 2, 3]));
      onDirty();
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS);
      expect(statuses.at(-1)!.refining).toBe(false);

      // A chunk stuck in Spark's queue: refining, until the grace runs out.
      live.pager.queued = true;
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      vi.advanceTimersByTime(SPLAT_QUEUE_GRACE_MS - 1);
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      vi.advanceTimersByTime(1);
      // Spark marks itself dirty every frame while queued: the next one ends it.
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(false);

      // A fetch in flight is pending however long it takes, and resets the grace.
      live.pager.fetching = true;
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      vi.advanceTimersByTime(10 * SPLAT_QUEUE_GRACE_MS);
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      // The fetch ends with its chunk queued: a fresh grace.
      live.pager.fetching = false;
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      // Spark consumes it: settled.
      live.pager.queued = false;
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(false);
    } finally {
      layer.dispose();
      vi.useRealTimers();
    }
  });

  // *Loading indicator*, The hold: with Spark settled, `refining` holds until
  // `requested` has been unchanged for SPLAT_REQUESTED_HOLD_MS, and its end is
  // reported with no `onDirty` or render.
  test("holds refining until requested is unchanged for the hold, on its own timer", async () => {
    const { layer, statuses, live, onDirty } = await withRenderer();
    try {
      live.pager = fakePager(4, 8, new Set([0, 1, 2, 3]));
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);

      // A recount with `requested` unchanged does not restart the hold.
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS - 1000);
      onDirty();
      expect(statuses.at(-1)!.refining).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(statuses.at(-1)!.refining).toBe(false);

      // A change restarts it, and one within it restarts it again.
      live.pager.fetchPriority.push({ splats: {}, chunk: 9 });
      onDirty();
      expect(statuses.at(-1)).toMatchObject({ pages: { requested: 5 }, refining: true });
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS - 1000);
      live.pager.fetchPriority.push({ splats: {}, chunk: 10 });
      onDirty();
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS - 1);
      expect(statuses.at(-1)!.refining).toBe(true);
      vi.advanceTimersByTime(1);
      expect(statuses.at(-1)).toMatchObject({ pages: { requested: 6 }, refining: false });

      // A renderer rebuilt on a new context brings a new pager: its first
      // count starts the hold afresh, even when it matches the old one.
      vi.advanceTimersByTime(SPLAT_REQUESTED_HOLD_MS);
      expect(statuses.at(-1)!.refining).toBe(false);
      (layer as unknown as { contextChanged(r: unknown): void }).contextChanged({});
      const rebuilt = (layer as unknown as { sparkRenderer: { pager: FakePager | undefined } }).sparkRenderer;
      rebuilt.pager = live.pager;
      onDirtyOf(rebuilt)();
      expect(statuses.at(-1)!.refining).toBe(true);

      // `dispose` leaves no timer behind.
      live.pager.fetchPriority.push({ splats: {}, chunk: 11 });
      onDirty();
      layer.dispose();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      layer.dispose();
      vi.useRealTimers();
    }
  });

  // *Settings*: Spark does not re-sort or redo the LoD for these alone with
  // the camera still, so a change also resets `sortedCenter` or sets `lodDirty`.
  test("hands sortRadial and coneFoveate to Spark's renderer, and makes a still view redo its sort or LoD", async () => {
    const spark = fakeSpark();
    const layer = await loadOne(spark, (l) => {
      l.setSortRadial(false);
      l.setConeFoveate(0.8);
    });
    expect(spark.rendererOptions[0]).toMatchObject({ sortRadial: false, coneFoveate: 0.8 });

    const live = (layer as unknown as { sparkRenderer: InstanceType<typeof spark.module.SparkRenderer> }).sparkRenderer;
    const repaint = vi.spyOn(layer as unknown as { repaint(): void }, "repaint");
    // As after a sort: the view's centre is known.
    live.sortedCenter.set(1, 2, 3);
    layer.setSortRadial(true);
    expect(live.sortRadial).toBe(true);
    expect(live.sortedCenter.toArray()).toEqual([-Infinity, -Infinity, -Infinity]);
    expect(live.lodDirty).toBe(false);
    expect(repaint).toHaveBeenCalledOnce();

    repaint.mockClear();
    live.sortedCenter.set(1, 2, 3);
    layer.setConeFoveate(1);
    expect(live.coneFoveate).toBe(1);
    expect(live.lodDirty).toBe(true);
    expect(live.sortedCenter.toArray()).toEqual([1, 2, 3]);
    expect(repaint).toHaveBeenCalledOnce();

    // The same value again changes nothing.
    repaint.mockClear();
    live.lodDirty = false;
    layer.setConeFoveate(1);
    layer.setSortRadial(true);
    expect(live.lodDirty).toBe(false);
    expect(live.sortedCenter.toArray()).toEqual([1, 2, 3]);
    expect(repaint).not.toHaveBeenCalled();
    layer.dispose();
  });

  // *Settings*: left alone, the renderer is made with Spark's own values,
  // which are DEFAULT_SPLAT_SETTINGS'.
  test("makes Spark's renderer with Spark's own sortRadial and coneFoveate by default", async () => {
    const spark = fakeSpark();
    const layer = await loadOne(spark);
    expect(spark.rendererOptions[0]).toMatchObject({ sortRadial: true, coneFoveate: 0.4 });
    expect(DEFAULT_SPLAT_SETTINGS).toMatchObject({ sortRadial: true, coneFoveate: 0.4 });
    layer.dispose();
  });

  // *Settings*: a new context remakes Spark's renderer with the settings as
  // they are now, not as they were when Spark first loaded.
  test("remakes Spark's renderer on a new context with the current budget, sort and foveation", async () => {
    const spark = fakeSpark();
    const layer = await loadOne(spark);
    layer.setLod(1_000_000, 0.5);
    layer.setSortRadial(false);
    layer.setConeFoveate(1);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    expect(spark.rendererOptions).toHaveLength(2);
    expect(spark.rendererOptions[1]).toMatchObject({
      lodSplatCount: 1_000_000,
      lodSplatScale: 0.5,
      sortRadial: false,
      coneFoveate: 1,
      pagedExtSplats: true,
      maxPagedSplats: 512 * 65_536,
    });
    layer.dispose();
  });

  test("disposes its meshes and Spark's renderer", async () => {
    const spark = fakeSpark();
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    const internals = layer as unknown as { sparkRenderer: { dispose: () => void } | null };
    const mesh = [...loadedOf(layer).values()][0].mesh;
    const renderer = internals.sparkRenderer!;
    layer.dispose();
    expect(mesh.dispose).toHaveBeenCalled();
    expect(renderer.dispose).toHaveBeenCalled();
  });

  test("reports no status after dispose, even from a load that fails later, and disposes a mesh that finishes later", async () => {
    const spark = fakeSpark({ failing: ["b-lod.rad"] });
    const { d } = deps({ "14/13723/7014": [splat("a", 121.5391, 25.0386), splat("b", 121.5395, 25.0387)] }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    expect(spark.urls).toHaveLength(2);
    const scene = (layer as unknown as { scene: THREE.Scene }).scene;
    const sceneAdd = vi.spyOn(scene, "add");
    layer.dispose();
    const before = statuses.length;

    await spark.finish("b-lod.rad");
    await spark.finish("a-lod.rad");
    expect(statuses).toHaveLength(before);
    expect(sceneAdd).not.toHaveBeenCalled();
    expect(spark.meshes.find((m) => m.url.endsWith("a-lod.rad"))!.dispose).toHaveBeenCalled();
  });

  test("dispose aborts a tile fetch still in flight", async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { d } = deps({});
    // Never answers: the fetch is still in flight when the layer goes.
    d.fetchFn = ((_url: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>(() => {});
    }) as typeof fetch;
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onAdd(attached().map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((s) => s && !s.aborted)).toBe(true);
    layer.dispose();
    expect(signals.every((s) => s?.aborted)).toBe(true);
  });

  // The whole chain, with nothing extra and nothing missing: points of a
  // capture, through the layer's projection, view and mesh matrices and the
  // mesh's world modifier, land where MapLibre's own mainMatrix puts them,
  // from the capture's lng/lat, ground, heading and scale alone. The
  // capture's metres are true (WGS 84) metres, drawn with the map's metres per
  // true metre on each axis.
  test.each(fixtures.captures.filter((_, i) => i % 3 === 0).map((c) => [`pitch ${c.view.pitch} bearing ${c.view.bearing}`, c] as const))(
    "draws a capture where MapLibre projects it: %s",
    async (_, c) => {
      // The spike's view centre, which the fixture's origin is the Mercator of.
      const centre = { lng: 121.5608, lat: 25.0345 };
      const s = { ...splat("a", 121.5611, 25.0347), groundZ: 24.5, headingDeg: 130, scale: 1.02 };
      const tile = tileKey({ ...lngLatToMercatorTile(s.lngLat), z: 14 });
      const spark = fakeSpark();
      const { d } = deps({ [tile]: [s] }, spark);
      const layer = new TestSplatLayer(SOURCE, d);
      layer.onAdd(attached(17.5, centre).map, { canvas: {} } as WebGL2RenderingContext);
      layer.setVisibility(true);
      await settle();
      await settle();
      await spark.finishNext();
      layer.render({} as WebGL2RenderingContext, { defaultProjectionData: { mainMatrix: c.mainMatrix } } as never);

      const { scene, camera } = layer.drawn!;
      // The capture's mesh, not Spark's renderer, which sits in the scene too.
      const mesh = scene.children.find((o) => "initialized" in o)!;
      scene.updateMatrixWorld();
      const main = new THREE.Matrix4().fromArray(c.mainMatrix);
      // A capture's metres are its own latitude's (*The frame*).
      const metre = metreInMercator(s.lngLat[1]);
      const axes = trueMetreAxes(s.lngLat[1]);
      const m = lngLatToMercator(s.lngLat[0], s.lngLat[1]);
      // The heading turns the capture's +y to (sin h, cos h) east/north, so its
      // +x is (cos h, −sin h); then the scale; then up is up.
      const h = (s.headingDeg * Math.PI) / 180;
      for (const [x, y, z] of [
        [0, 0, 0],
        [10, 4, 2],
        [-35, 60, 12],
      ]) {
        const world = modified(mesh, new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld));
        const ours = new THREE.Vector4(world.x, world.y, world.z, 1)
          .applyMatrix4(camera.matrixWorldInverse)
          .applyMatrix4(camera.projectionMatrix);
        const east = axes.east * s.scale * (x * Math.cos(h) + y * Math.sin(h));
        const north = axes.north * s.scale * (-x * Math.sin(h) + y * Math.cos(h));
        // Local z = groundZ is the map's ground.
        const up = s.scale * (z - s.groundZ);
        const theirs = new THREE.Vector4(m.x + east * metre, m.y - north * metre, up * metre, 1).applyMatrix4(main);
        expect(ours.x / ours.w).toBeCloseTo(theirs.x / theirs.w, 9);
        expect(ours.y / ours.w).toBeCloseTo(theirs.y / theirs.w, 9);
        expect(ours.z / ours.w).toBeCloseTo(theirs.z / theirs.w, 9);
      }
      // The two world matrices are each other's inverse, set once each.
      const id = camera.matrixWorld.clone().multiply(camera.matrixWorldInverse).elements;
      id.forEach((v, i) => expect(v).toBeCloseTo(new THREE.Matrix4().elements[i], 9));
      layer.dispose();
    },
  );
});

// The frame is fixed while navigating: Spark caches each mesh's world transform
// a tick after the draw, so a transform that moved per frame drew the captures
// at a stale origin against the live camera (*The frame*).
describe("ThreeSplatLayer frame", () => {
  async function loadedAt(centre: { lng: number; lat: number }) {
    const s = splat("a", centre.lng + 0.0003, centre.lat + 0.0002);
    const tile = tileKey({ ...lngLatToMercatorTile(s.lngLat), z: 14 });
    const spark = fakeSpark();
    const { d } = deps({ [tile]: [s] }, spark);
    const layer = new TestSplatLayer(SOURCE, d);
    const view = { centre };
    const { map } = attached(17.5, centre);
    (map as unknown as { getCenter: () => typeof centre }).getCenter = () => view.centre;
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    await spark.finishNext();
    const mesh = () => loadedOf(layer).get("a")!.mesh;
    const settled = () => (layer as unknown as { viewSettled: () => void }).viewSettled();
    const draw = () =>
      layer.render({} as WebGL2RenderingContext, { defaultProjectionData: { mainMatrix: fixtures.captures[0].mainMatrix } } as never);
    return { layer, view, mesh, settled, draw };
  }

  /** `metres` east of `centre`. */
  const east = (centre: { lng: number; lat: number }, metres: number) => ({
    lng: centre.lng + (metres / (40_075_016.686 * Math.cos((centre.lat * Math.PI) / 180))) * 360,
    lat: centre.lat,
  });

  test("a mesh's matrix does not change across draws at different centres; the camera does", async () => {
    const start = { lng: 121.5608, lat: 25.0345 };
    const { layer, view, mesh, draw } = await loadedAt(start);
    draw();
    const before = mesh().matrix.clone();
    const camera = layer.drawn!.camera.matrixWorld.clone();
    view.centre = { lng: 121.5640, lat: 25.0370 };
    draw();
    expect(mesh().matrix.equals(before)).toBe(true);
    // Same mainMatrix, so the camera moves only if the frame does. It does not:
    // only MapLibre's matrix moves the camera.
    expect(layer.drawn!.camera.matrixWorld.equals(camera)).toBe(true);
    layer.dispose();
  });

  // *The camera object* in the spec.
  test("hands Spark a PerspectiveCamera whose projection is decomposeCamera's P, each frame", async () => {
    const start = { lng: 121.5608, lat: 25.0345 };
    const { layer } = await loadedAt(start);
    // The first view's centre is the anchor (*The anchor*).
    const anchor = frameAt(start.lng, start.lat);
    const frame = mercatorFrame(anchor.origin, anchor.metre);
    // Spied after the camera is made: three's constructor calls it once.
    const update = vi.spyOn(THREE.PerspectiveCamera.prototype, "updateProjectionMatrix");
    for (const c of [fixtures.captures[0], fixtures.captures[5]]) {
      const args = { defaultProjectionData: { mainMatrix: c.mainMatrix } } as never;
      layer.render({} as WebGL2RenderingContext, args);
      const camera = layer.drawn!.camera;
      expect(camera).toBeInstanceOf(THREE.PerspectiveCamera);
      const p = decomposeCamera(projection(args, frame)).projection;
      camera.projectionMatrix.elements.forEach((v, i) => expect(v).toBeCloseTo(p.elements[i], 12));
      // Not three's own, from its default fov 50° and aspect 1.
      const fromFov = new THREE.PerspectiveCamera().projectionMatrix;
      expect(camera.projectionMatrix.equals(fromFov)).toBe(false);
      const id = camera.projectionMatrixInverse.clone().multiply(camera.projectionMatrix).elements;
      id.forEach((v, i) => expect(v).toBeCloseTo(new THREE.Matrix4().elements[i], 9));
    }
    expect(update.mock.contexts).not.toContain(layer.drawn!.camera);
    update.mockRestore();
    layer.dispose();
  });

  // Both settle while hidden: shown, a capture this far from the centre is
  // unloaded (SPLAT_KEEP_M), and the rebase is for the captures loaded next.
  test("viewSettled moves the anchor past SPLAT_REBASE_M and not within it", async () => {
    const start = { lng: 121.5608, lat: 25.0345 };
    const { layer, view, mesh, settled } = await loadedAt(start);
    layer.setVisibility(false);
    const before = mesh().matrix.clone();
    view.centre = east(start, SPLAT_REBASE_M - 100);
    settled();
    expect(mesh().matrix.equals(before)).toBe(true);
    view.centre = east(start, SPLAT_REBASE_M + 100);
    settled();
    // Re-placed from the new anchor: ~20.1 km west of it.
    const x = new THREE.Vector3().setFromMatrixPosition(mesh().matrix).x;
    expect(x).toBeLessThan(-(SPLAT_REBASE_M - 100));
    layer.dispose();
  });

  test("after a rebase the capture still lands where MapLibre projects it", async () => {
    const start = { lng: 121.5608, lat: 25.0345 };
    const { layer, view, mesh, settled, draw } = await loadedAt(start);
    layer.setVisibility(false);
    view.centre = east(start, SPLAT_REBASE_M + 500);
    settled();
    layer.setVisibility(true);
    draw();
    const { camera } = layer.drawn!;
    mesh().updateMatrixWorld();
    const main = new THREE.Matrix4().fromArray(fixtures.captures[0].mainMatrix);
    const m = lngLatToMercator(start.lng + 0.0003, start.lat + 0.0002);
    const ours = new THREE.Vector4(0, 0, 0, 1)
      .applyMatrix4(mesh().matrixWorld)
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix);
    const theirs = new THREE.Vector4(m.x, m.y, 0, 1).applyMatrix4(main);
    expect(ours.x / ours.w).toBeCloseTo(theirs.x / theirs.w, 9);
    expect(ours.y / ours.w).toBeCloseTo(theirs.y / theirs.w, 9);
    expect(ours.z / ours.w).toBeCloseTo(theirs.z / theirs.w, 9);
    // And the stretch moved with it: 100 m east of the origin is still
    // `axes.east` map metres per true metre from it.
    const at = new THREE.Vector3().setFromMatrixPosition(mesh().matrixWorld);
    const p = modified(mesh(), new THREE.Vector3(100, 0, 0).applyMatrix4(mesh().matrixWorld));
    const k = metreInMercator(start.lat + 0.0002) / metreInMercator(view.centre.lat);
    expect(p.x - at.x).toBeCloseTo(100 * k * trueMetreAxes(start.lat + 0.0002).east, 6);
    expect(p.y - at.y).toBeCloseTo(0, 6);
    layer.dispose();
  });

  // *The frame*: Spark keeps one scale of a mesh's matrix, so the per-axis
  // part is a world modifier, about the capture's origin, at its latitude.
  test("each capture is stretched about its own origin by its latitude's axes", async () => {
    const start = { lng: 121.5608, lat: 25.0345 };
    const { layer, mesh } = await loadedAt(start);
    mesh().updateMatrixWorld();
    const at = new THREE.Vector3().setFromMatrixPosition(mesh().matrixWorld);
    const { east, north } = trueMetreAxes(start.lat + 0.0002);
    expect(modified(mesh(), at.clone()).distanceTo(at)).toBeLessThan(1e-9);
    const p = modified(mesh(), at.clone().add(new THREE.Vector3(10, 20, 3)));
    expect(p.x - at.x).toBeCloseTo(10 * east, 9);
    expect(p.y - at.y).toBeCloseTo(20 * north, 9);
    expect(p.z - at.z).toBeCloseTo(3, 9);
    // The modifier's origin is a uniform: Spark regenerates on a new version.
    expect((mesh() as unknown as { updateVersion: ReturnType<typeof vi.fn> }).updateVersion).toHaveBeenCalled();
    layer.dispose();
  });
});

// *Which captures load*, Drawn: only the loaded captures nearest the view are
// drawn, 0.3 of the page pool's worth; the rest stay in the scene, hidden.
describe("ThreeSplatLayer drawn", () => {
  const TILE = "14/13723/7014";
  /** Four captures about 50 m apart, eastwards, in one tile. */
  const row = [0, 1, 2, 3].map((i) => splat(`c${i}`, 121.5385 + i * 0.0005, 25.0386));
  const westEnd = { lng: row[0].lngLat[0], lat: 25.0386 };
  const eastEnd = { lng: row[3].lngLat[0], lat: 25.0386 };

  /**
   * Shown at `centre`, with Spark's pool `pages` pages (on mobile; desktop
   * passes its own), and, unless `finishAll` is false, every capture loaded.
   */
  async function shown({
    pages = 7,
    mobile = true,
    centre = westEnd,
    finishAll = true,
  }: { pages?: number; mobile?: boolean; centre?: typeof westEnd; finishAll?: boolean } = {}) {
    const spark = fakeSpark({ mobile, mobilePages: pages });
    const { d } = deps({ [TILE]: row }, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (st) => statuses.push(st);
    const view = { centre };
    const { f, map } = attached(17.5, centre);
    (map as unknown as { getCenter: () => typeof centre }).getCenter = () => view.centre;
    const repaint = vi.fn();
    (map as unknown as { triggerRepaint: () => void }).triggerRepaint = repaint;
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    if (finishAll) {
      for (let i = 0; i < row.length; i++) await spark.finishNext();
      await settle();
    }
    const moveend = () => {
      for (const fn of f.listeners.get("moveend") ?? []) (fn as () => void)();
    };
    return { layer, spark, view, statuses, repaint, moveend };
  }

  const visibleIds = (layer: ThreeSplatLayer) =>
    [...loadedOf(layer)].filter(([, v]) => v.mesh.visible).map(([id]) => id).sort();
  const scene = (layer: ThreeSplatLayer) => (layer as unknown as { scene: THREE.Scene }).scene;
  const drawLimit = (layer: ThreeSplatLayer) => (layer as unknown as { drawLimit: () => number | null }).drawLimit();

  test("past the limit, only the nearest are visible, and the rest stay in the scene, hidden", async () => {
    // 7 pages: a limit of floor(7 × 0.3) = 2.
    const { layer, statuses } = await shown();
    expect(loadedOf(layer).size).toBe(4);
    expect(visibleIds(layer)).toEqual(["c0", "c1"]);
    for (const [, { mesh }] of loadedOf(layer)) expect(scene(layer).children).toContain(mesh);
    expect(statuses.at(-1)).toMatchObject({ loaded: 4, drawn: 2 });
    layer.dispose();
  });

  test("within the limit, every loaded capture is drawn", async () => {
    const { layer, statuses } = await shown({ pages: 14 });
    expect(visibleIds(layer)).toEqual(["c0", "c1", "c2", "c3"]);
    expect(statuses.at(-1)).toMatchObject({ loaded: 4, drawn: 4 });
    layer.dispose();
  });

  test("the limit is 0.3 of the renderer's pool: desktop's own 512 pages give 153, 96 give 28", async () => {
    for (const [options, limit] of [
      [{ mobile: false }, 153],
      [{ pages: 128 }, 38],
      [{ pages: 96 }, 28],
    ] as const) {
      const { layer } = await shown(options);
      expect(drawLimit(layer)).toBe(limit);
      layer.dispose();
    }
  });

  test("there is no limit before Spark's renderer exists", () => {
    const layer = new TestSplatLayer(SOURCE, deps({}).d);
    expect(drawLimit(layer)).toBeNull();
    layer.dispose();
  });

  test("a moveend toward the hidden ones shows them, hides the farthest, and requests a frame; one that changes nothing requests none", async () => {
    const { layer, view, repaint, moveend } = await shown();
    repaint.mockClear();
    moveend();
    await settle();
    expect(repaint).not.toHaveBeenCalled();

    view.centre = eastEnd;
    moveend();
    await settle();
    expect(visibleIds(layer)).toEqual(["c2", "c3"]);
    expect(repaint).toHaveBeenCalledOnce();
    layer.dispose();
  });

  test("a nearer capture that finishes loading hides the farthest drawn one", async () => {
    // Shown at the east end, so the queue loads c3, c2, c1 first, then c0.
    const { layer, spark } = await shown({ centre: eastEnd, finishAll: false });
    // Finish c1 and c2 only: both drawn.
    await spark.finish("c2-lod.rad");
    await spark.finish("c1-lod.rad");
    expect(visibleIds(layer)).toEqual(["c1", "c2"]);
    // c3, the nearest, finishes: c1, now the farthest, is hidden.
    await spark.finish("c3-lod.rad");
    expect(visibleIds(layer)).toEqual(["c2", "c3"]);
    layer.dispose();
  });

  test("a capture that finishes loading while the layer is hidden stays hidden until the next plan picks it", async () => {
    const { layer, spark, statuses } = await shown({ finishAll: false });
    layer.setVisibility(false);
    // The three loads in flight (c0, c1, c2) finish while hidden.
    for (let i = 0; i < 3; i++) await spark.finishNext();
    expect(loadedOf(layer).size).toBe(3);
    expect(visibleIds(layer)).toEqual([]);
    expect(statuses.at(-1)).toMatchObject({ loaded: 3, drawn: 0 });

    layer.setVisibility(true);
    expect(visibleIds(layer)).toEqual(["c0", "c1"]);
    expect(statuses.at(-1)).toMatchObject({ loaded: 3, drawn: 2 });
    layer.dispose();
  });
});

// *Which captures load*: what is held is bounded by distance and by count.
describe("ThreeSplatLayer unloading", () => {
  const east = (centre: { lng: number; lat: number }, metres: number) => ({
    lng: centre.lng + (metres / (40_075_016.686 * Math.cos((centre.lat * Math.PI) / 180))) * 360,
    lat: centre.lat,
  });
  const internals = (layer: ThreeSplatLayer) =>
    layer as unknown as {
      scene: THREE.Scene;
      viewSettled: () => void;
    };

  async function shownAt(byTile: Record<string, Splat[]>, centre: { lng: number; lat: number }) {
    const spark = fakeSpark();
    const { d } = deps(byTile, spark);
    const statuses: SplatStatus[] = [];
    const layer = new TestSplatLayer(SOURCE, d);
    layer.onStatus = (s) => statuses.push(s);
    const view = { centre };
    const { map } = attached(17.5, centre);
    (map as unknown as { getCenter: () => typeof centre }).getCenter = () => view.centre;
    layer.onAdd(map, { canvas: {} } as WebGL2RenderingContext);
    layer.setVisibility(true);
    await settle();
    await settle();
    return { layer, spark, view, statuses };
  }

  test("a capture still loading when a settled view puts it past SPLAT_KEEP_M is disposed when it finishes, never added", async () => {
    const start = { lng: 121.539, lat: 25.0386 };
    const a = splat("a", 121.5391, 25.0386);
    const { layer, spark, view, statuses } = await shownAt({ "14/13723/7014": [a] }, start);
    expect(spark.urls).toEqual(["/files/3dgs-lod/a-lod.rad"]);

    view.centre = east(start, SPLAT_KEEP_M + 100);
    internals(layer).viewSettled();
    expect(statuses.at(-1)).toMatchObject({ known: 0, loaded: 0, loading: [] });

    const added: THREE.Object3D[] = [];
    const scene = internals(layer).scene;
    const add = scene.add.bind(scene);
    scene.add = (...o: THREE.Object3D[]) => (added.push(...o), add(...o));
    await spark.finishNext();
    expect(loadedOf(layer).has("a")).toBe(false);
    expect(added).toEqual([]);
    expect(spark.meshes[0].dispose).toHaveBeenCalled();
    expect(statuses.at(-1)).toMatchObject({ known: 0, loaded: 0, loading: [], errors: [] });
    layer.dispose();
  });

  test("a capture past SPLAT_KEEP_M is unloaded on a settled view, and loads again when its tile returns", async () => {
    const start = { lng: 121.539, lat: 25.0386 };
    const a = splat("a", 121.5391, 25.0386);
    const { layer, spark, view, statuses } = await shownAt({ "14/13723/7014": [a] }, start);
    await spark.finishNext();
    const mesh = loadedOf(layer).get("a")!.mesh;

    view.centre = east(start, SPLAT_KEEP_M - 100);
    internals(layer).viewSettled();
    expect(loadedOf(layer).has("a")).toBe(true);

    view.centre = east(start, SPLAT_KEEP_M + 100);
    internals(layer).viewSettled();
    expect(loadedOf(layer).has("a")).toBe(false);
    expect(mesh.dispose).toHaveBeenCalled();
    expect(internals(layer).scene.children).not.toContain(mesh);
    expect(statuses.at(-1)).toMatchObject({ known: 0, loaded: 0 });

    view.centre = start;
    internals(layer).viewSettled();
    await settle();
    await spark.finishNext();
    expect(spark.urls).toEqual(["/files/3dgs-lod/a-lod.rad", "/files/3dgs-lod/a-lod.rad"]);
    expect(statuses.at(-1)).toMatchObject({ known: 1, loaded: 1 });
    layer.dispose();
  });

  test("nothing is unloaded while hidden", async () => {
    const start = { lng: 121.539, lat: 25.0386 };
    const { layer, spark, view } = await shownAt({ "14/13723/7014": [splat("a", 121.5391, 25.0386)] }, start);
    await spark.finishNext();
    layer.setVisibility(false);
    view.centre = east(start, SPLAT_KEEP_M + 1000);
    internals(layer).viewSettled();
    expect(loadedOf(layer).has("a")).toBe(true);
    layer.dispose();
  });

  test("past SPLAT_MAX_CAPTURES a nearer capture unloads the farthest, and a farther one waits", async () => {
    // A row of captures 5 m apart, eastwards, all in one tile.
    const row = Array.from({ length: SPLAT_MAX_CAPTURES + 1 }, (_, i) =>
      splat(`c${String(i).padStart(3, "0")}`, 121.5385 + i * 0.00005, 25.0386),
    );
    const west = { lng: row[0].lngLat[0], lat: 25.0386 };
    const { layer, spark, view } = await shownAt({ "14/13723/7014": row }, west);
    for (let i = 0; i < SPLAT_MAX_CAPTURES; i++) await spark.finishNext();
    await settle();
    const ids = () => [...loadedOf(layer).keys()].sort();
    // The last, the farthest from the west end, waits.
    expect(ids()).toEqual(row.slice(0, SPLAT_MAX_CAPTURES).map((s) => s.id));
    expect(spark.urls).toHaveLength(SPLAT_MAX_CAPTURES);

    // From the east end it is the nearest, and the first is the farthest.
    view.centre = { lng: row.at(-1)!.lngLat[0], lat: 25.0386 };
    internals(layer).viewSettled();
    await settle();
    await spark.finishNext();
    await settle();
    expect(ids()).toEqual(row.slice(1).map((s) => s.id));
    expect(loadedOf(layer).size).toBe(SPLAT_MAX_CAPTURES);
    // The first is found again in the tile, and now waits in turn.
    expect(spark.urls).toHaveLength(SPLAT_MAX_CAPTURES + 1);
    layer.dispose();
  });

  // The keep radius must exceed the farthest a capture can load from, or one
  // just loaded at the edge would be unloaded on the next settle.
  test("SPLAT_KEEP_M exceeds the farthest planned tile, at any latitude the map shows captures", () => {
    for (const lat of [0, 25.04, 45, 60]) {
      const centre = lngLatToMercator(121.5, lat);
      const metre = metreInMercator(lat);
      // A footprint far larger than the fetch square: the clip decides.
      const d = 0.5;
      const huge: [number, number][] = [[121.5 - d, lat - d], [121.5 + d, lat - d], [121.5 + d, lat + d], [121.5 - d, lat + d]];
      let farthest = 0;
      for (const t of planTiles({ origin: centre, metre }, huge, SPLAT_FETCH_HALF_M)) {
        for (const [cx, cy] of [[t.x, t.y], [t.x + 1, t.y], [t.x, t.y + 1], [t.x + 1, t.y + 1]]) {
          const dist = Math.hypot(cx / 2 ** 14 - centre.x, cy / 2 ** 14 - centre.y) / metre;
          farthest = Math.max(farthest, dist);
        }
      }
      expect(farthest).toBeLessThan(SPLAT_KEEP_M);
    }
  });
});

function lngLatToMercatorTile([lng, lat]: [number, number]) {
  const p = lngLatToMercator(lng, lat);
  return { x: Math.floor(p.x * 2 ** 14), y: Math.floor(p.y * 2 ** 14) };
}
