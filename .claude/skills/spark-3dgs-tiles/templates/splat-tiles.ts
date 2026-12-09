/**
 * Streams a 3DGS tile mosaic into a standalone three.js scene: reads the MVT
 * index, places each capture in a z-up true-metre ENU frame centred on
 * `origin`, and lets `Residency` decide what loads and what is drawn.
 * See references/integration-standalone.md and references/load-order.md.
 * For a MapLibre custom layer keep the residency/loading parts and replace
 * `enu`, the camera handling and placement (references/integration-maplibre.md).
 */
import * as THREE from "three";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf"; // pbf ^5
import { drawLimitOf } from "./spark-config";
import { DEFAULT_RESIDENCY_SETTINGS, Residency, type Geometry, type ResidencySettings } from "./residency";

type Spark = typeof import("@sparkjsdev/spark");
type SplatMesh = InstanceType<Spark["SplatMesh"]>;
type SparkRenderer = InstanceType<Spark["SparkRenderer"]>;

export interface SplatSource {
  /** Martin base URL, or "/tiles" behind a same-origin proxy. */
  tiles: string;
  /** File server base URL, or "/files". */
  files: string;
  /** MVT source and layer name. */
  layer: string;
  /** Path of a capture's LoD header from its URL-encoded stem. */
  lodPath: (stem: string) => string;
}

/** One MVT feature's properties (references/tile-server-contract.md, *Feature properties*). */
export interface Feature {
  splat_id: string;
  file: string;
  lng: number;
  lat: number;
  ground_z: number;
  heading_deg: number;
  scale: number;
  /** The scans the tile was built from, ';'-separated; display only, '' when unknown. */
  scans: string;
}

interface Capture extends Feature {
  id: string;
  /** True metres east / north of the scene origin. */
  e: number;
  n: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * A feature's properties, or `null` for one with a missing or invalid property:
 * drawing a capture in the wrong place is worse than not drawing it.
 */
export function featureOf(props: Record<string, unknown>): Feature | null {
  const { splat_id, file, lng, lat, ground_z, heading_deg, scale, scans = "" } = props;
  if (typeof splat_id !== "string" || splat_id === "") return null;
  if (typeof file !== "string" || file === "" || file.includes("/")) return null;
  if (!finite(lng) || !finite(lat) || !finite(ground_z) || !finite(heading_deg)) return null;
  if (!finite(scale) || scale <= 0 || typeof scans !== "string") return null;
  return { splat_id, file, lng, lat, ground_z, heading_deg, scale, scans };
}

interface View {
  /** Where distances are measured from: the camera's ground point ahead. */
  cx: number;
  cy: number;
}

export interface SplatTilesOptions {
  spark: Spark;
  scene: THREE.Scene;
  sparkRenderer: SparkRenderer;
  camera: THREE.PerspectiveCamera;
  source: SplatSource;
  origin: { lng: number; lat: number };
  /** Index zoom. */
  zoom?: number; // 14
  /** Queue captures within this half-width around the view centre (layer A). */
  queueHalfM?: number; // 2048
  /** Lower every capture by this local z instead of its own `ground_z` (no edge steps). */
  sharedGroundZ?: number;
  residency?: ResidencySettings;
  onChange?: () => void;
}

export function createSplatTiles(opts: SplatTilesOptions) {
  const zoom = opts.zoom ?? 14;
  const queueHalfM = opts.queueHalfM ?? 2048;
  const fetched = new Map<string, Promise<Capture[]>>();

  const geometry: Geometry<Capture, View> = {
    distanceM: (c, v) => Math.hypot(c.e - v.cx, c.n - v.cy),
  };
  const residency = new Residency<Capture, SplatMesh, View>(geometry, opts.residency ?? DEFAULT_RESIDENCY_SETTINGS);
  let planned = false;
  let disposed = false;

  function currentView(): View {
    const cam = opts.camera;
    cam.updateMatrixWorld();
    const pos = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    // Ground point ahead (z = 0 is the ground after lowering); fall back to below the camera.
    const t = fwd.z < -1e-3 ? -pos.z / fwd.z : 0;
    const ground = pos.clone().addScaledVector(fwd, Math.min(t, queueHalfM));
    return { cx: ground.x, cy: ground.y };
  }

  /** Layer A: queue captures from the index tiles around the view; then load. */
  async function plan(): Promise<void> {
    const view = currentView();
    planned = true;
    for (const h of residency.settle(view)) unload(h.value);
    const sw = lngLatOf(view.cx - queueHalfM, view.cy - queueHalfM);
    const ne = lngLatOf(view.cx + queueHalfM, view.cy + queueHalfM);
    const swTile = tileOf(sw.lng, sw.lat, zoom);
    const neTile = tileOf(ne.lng, ne.lat, zoom);
    const jobs: Promise<Capture[]>[] = [];
    // One extra ring: a capture's point can sit in a neighbouring index tile.
    for (let x = Math.min(swTile.x, neTile.x) - 1; x <= Math.max(swTile.x, neTile.x) + 1; x++)
      for (let y = Math.min(swTile.y, neTile.y) - 1; y <= Math.max(swTile.y, neTile.y) + 1; y++) jobs.push(indexTile(x, y));
    const all = (await Promise.all(jobs)).flat();
    if (disposed) return;
    const near = all
      .filter((c) => Math.abs(c.e - view.cx) <= queueHalfM && Math.abs(c.n - view.cy) <= queueHalfM)
      .sort((p, q) => geometry.distanceM(p, view) - geometry.distanceM(q, view));
    residency.offer(near);
    pump();
    applyDrawn(currentView());
  }

  /** Layer B: start loads until the residency says wait, ranked against the newest view. */
  function pump(): void {
    if (disposed || !planned) return;
    const view = currentView();
    for (let due = residency.next(view); due; due = residency.next(view)) {
      if (due.evicted) unload(due.evicted.value);
      void load(due.capture);
    }
  }

  async function load(c: Capture): Promise<void> {
    const stem = encodeURIComponent(c.file.replace(/\.[^.]+$/, ""));
    const mesh = new opts.spark.SplatMesh({ url: `${opts.source.files}${opts.source.lodPath(stem)}`, paged: true });
    place(mesh, c);
    try {
      await mesh.initialized;
    } catch (err) {
      mesh.dispose();
      residency.failed(c, String(err));
      pump();
      opts.onChange?.();
      return;
    }
    if (disposed || !residency.done(c, mesh)) {
      mesh.dispose(); // forgotten while loading
    } else {
      mesh.visible = false; // joins hidden; applyDrawn decides
      opts.scene.add(mesh);
      applyDrawn(currentView());
    }
    pump();
    opts.onChange?.();
  }

  function place(mesh: SplatMesh, c: Capture): void {
    const groundZ = opts.sharedGroundZ ?? c.ground_z;
    mesh.position.set(c.e, c.n, -groundZ * c.scale); // ground lands at z = 0
    mesh.rotation.z = (-c.heading_deg * Math.PI) / 180; // file +y -> true heading
    mesh.scale.setScalar(c.scale); // file units -> true metres
  }

  function unload(mesh: SplatMesh): void {
    opts.scene.remove(mesh);
    mesh.dispose();
  }

  /**
   * Layer C: only the drawLimit captures nearest the view centre are visible.
   * Called on every plan and after every finished load, never per frame.
   */
  function applyDrawn(view: View): void {
    const ids = residency.drawn(view, drawLimitOf(opts.sparkRenderer));
    let changed = false;
    for (const h of residency.held()) {
      const want = ids.has(h.capture.id);
      if (h.value.visible !== want) {
        h.value.visible = want;
        changed = true;
      }
    }
    if (changed) opts.onChange?.();
  }

  async function indexTile(x: number, y: number): Promise<Capture[]> {
    const key = `${x}/${y}`;
    let p = fetched.get(key);
    if (!p) {
      p = fetchIndexTile(x, y).catch((err) => {
        fetched.delete(key); // retry on a later plan
        console.warn(`splat index ${key}:`, err);
        return [];
      });
      fetched.set(key, p);
    }
    return p;
  }

  async function fetchIndexTile(x: number, y: number): Promise<Capture[]> {
    const res = await fetch(`${opts.source.tiles}/${opts.source.layer}/${zoom}/${x}/${y}`);
    if (res.status === 204) return [];
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tile = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())));
    const layer = tile.layers[opts.source.layer];
    if (!layer) return [];
    const captures: Capture[] = [];
    for (let i = 0; i < layer.length; i++) {
      const f = featureOf(layer.feature(i).properties);
      if (!f) continue; // schema drift: skip rather than misplace
      const { e, n } = enu(f.lng, f.lat); // properties, never the quantized geometry
      captures.push({ ...f, id: f.splat_id, e, n });
    }
    return captures;
  }

  // lng/lat <-> true metres east/north of origin (WGS 84 radii; mm-exact within a few km).
  const { metresPerDegLng, metresPerDegLat } = wgs84MetresPerDegree(opts.origin.lat);
  function enu(lng: number, lat: number) {
    return { e: (lng - opts.origin.lng) * metresPerDegLng, n: (lat - opts.origin.lat) * metresPerDegLat };
  }
  function lngLatOf(e: number, n: number) {
    return { lng: opts.origin.lng + e / metresPerDegLng, lat: opts.origin.lat + n / metresPerDegLat };
  }

  return {
    /** Call when the camera stops (controls "end", map "moveend"/"idle") and once at start. */
    plan,
    status: () => residency.counts(),
    dispose(): void {
      disposed = true;
      for (const h of residency.clear()) unload(h.value);
    },
  };
}

/** The index tile (XYZ, Web Mercator) containing a point. */
export function tileOf(lng: number, lat: number, z: number) {
  const tilesPerSide = 2 ** z;
  const latRad = (lat * Math.PI) / 180;
  return {
    x: Math.floor(((lng + 180) / 360) * tilesPerSide),
    y: Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * tilesPerSide),
  };
}

const WGS84_SEMI_MAJOR_M = 6378137;
const WGS84_ECCENTRICITY_SQ = 6.69437999014e-3;

/** True metres per degree of longitude and latitude at `lat` (WGS 84 radii of curvature). */
export function wgs84MetresPerDegree(lat: number) {
  const phi = (lat * Math.PI) / 180;
  const w = 1 - WGS84_ECCENTRICITY_SQ * Math.sin(phi) ** 2;
  const primeVerticalM = WGS84_SEMI_MAJOR_M / Math.sqrt(w);
  const meridianM = (WGS84_SEMI_MAJOR_M * (1 - WGS84_ECCENTRICITY_SQ)) / w ** 1.5;
  const radPerDeg = Math.PI / 180;
  return { metresPerDegLng: radPerDeg * primeVerticalM * Math.cos(phi), metresPerDegLat: radPerDeg * meridianM };
}
