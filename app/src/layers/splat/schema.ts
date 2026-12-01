import {
  decodeMvt,
  lngLatToMercator,
  type MercatorPoint,
  type TileSource,
} from "../../lib/tiles";
import { captureLocal } from "./frame";

/**
 * Where the captures are: the host's descriptor (`src/sources.ts`). The layer
 * knows no endpoint. See *`SplatSource`* in `specs/spec.md`.
 */
export interface SplatSource {
  /** Martin's tile template for the `splats` table; may be relative. */
  tiles: string;
  /** The MVT layer inside each tile. */
  sourceLayer: string;
  /**
   * Where the cleaned captures are; a capture's file is this plus its `file`.
   * Part of infra's published interface; the layer never fetches it.
   */
  files: string;
  /** Where the LoD trees the layer draws are; see `lodUrlOf`. */
  lodFiles: string;
  /** Rendered by the host whenever a capture is drawn. */
  attribution: string;
  name: string;
  /**
   * The local z drawn at the map's ground for every capture when the layer's
   * `snapToGround` is off. A dataset fact; see *The shared ground*.
   */
  sharedGroundZ: number;
  /**
   * A capture's square, in its own units, about its origin along its local
   * axes: what a click is tested against (`captureAt`). A dataset fact.
   */
  captureSizeM: number;
}

/** One capture, a tile of infra's mosaic, as infra placed it from its georeference. */
export interface Splat {
  id: string;
  file: string;
  /** Where the capture's local (0, 0) lands: exact, from `lng`/`lat`. */
  lngLat: [number, number];
  /** The capture's ground as a local z, in capture units: drawn at the map's ground. */
  groundZ: number;
  /** Of the capture's local +y, degrees clockwise from north. */
  headingDeg: number;
  /** Capture units to metres. */
  scale: number;
  bytes: number;
  /** The scans it was built from, most voxels won first; `[]` when unknown. */
  scans: string[];
}

/** The `splats` table's published property names (`infra/martin.yaml`). */
export const SPLAT_PROPS = {
  id: "splat_id",
  file: "file",
  bytes: "bytes",
  groundZ: "ground_z",
  headingDeg: "heading_deg",
  scale: "scale",
  lng: "lng",
  lat: "lat",
  scans: "scans",
} as const;

/** Web Mercator's latitude limit, where the map stops. */
const MAX_LAT = 85.06;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * The one reading of a capture. `null`, never a guess, for a feature with a
 * missing or invalid property: infra validates on load, so this is a schema
 * drift, and drawing a capture in the wrong place is worse than not at all.
 * The origin is the `lng`/`lat` properties, never the feature's point: MVT
 * snaps that to the tile's grid, about 0.54 m at z14 (*Martin: the `splats`
 * source*), so the geometry is not read at all.
 */
export function splatOf(props: Record<string, unknown>): Splat | null {
  const id = props[SPLAT_PROPS.id];
  const file = props[SPLAT_PROPS.file];
  const bytes = props[SPLAT_PROPS.bytes];
  const groundZ = props[SPLAT_PROPS.groundZ];
  const headingDeg = props[SPLAT_PROPS.headingDeg];
  const scale = props[SPLAT_PROPS.scale];
  const lng = props[SPLAT_PROPS.lng];
  const lat = props[SPLAT_PROPS.lat];
  const scans = scansOf(props[SPLAT_PROPS.scans]);
  if (scans === null) return null;
  if (typeof id !== "string" || id === "") return null;
  if (typeof file !== "string" || file === "" || file.includes("/")) return null;
  if (!finite(bytes) || !finite(groundZ) || !finite(headingDeg) || !finite(scale) || scale <= 0) return null;
  if (!finite(lng) || !finite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > MAX_LAT) return null;
  return { id, file, lngLat: [lng, lat], groundZ, headingDeg, scale, bytes, scans };
}

/**
 * The `scans` property: `;`-separated names, each trimmed; `""` is none. An
 * empty name or a name twice is invalid, as the loader holds it.
 */
function scansOf(v: unknown): string[] | null {
  if (typeof v !== "string") return null;
  if (v.trim() === "") return [];
  const names = v.split(";").map((n) => n.trim());
  return names.includes("") || new Set(names).size !== names.length ? null : names;
}

/**
 * The capture whose square holds a point, or `null`. The point is moved into
 * each capture's own units by `captureLocal` (`frame.ts`), the placement's
 * inverse beside the placement. On a shared edge the origin nearer in true
 * metres wins, then the id. See *Picking a tile* in `specs/spec.md`.
 */
export function captureAt<S extends Pick<Splat, "id" | "lngLat" | "headingDeg" | "scale">>(
  splats: Iterable<S>,
  lng: number,
  lat: number,
  sizeM: number,
): S | null {
  const half = sizeM / 2;
  let best: { splat: S; dist: number } | null = null;
  for (const s of splats) {
    const [x, y] = captureLocal(s, lng, lat);
    if (Math.abs(x) > half || Math.abs(y) > half) continue;
    // The turn keeps lengths and the scale is uniform: true metres.
    const dist = Math.hypot(x, y) * s.scale;
    if (!best || dist < best.dist || (dist === best.dist && s.id < best.splat.id)) best = { splat: s, dist };
  }
  return best?.splat ?? null;
}

/**
 * The capture's paged LoD tree, which is what the layer draws: the header
 * `<stem>-lod.rad` under the descriptor's `lodFiles`, where `<stem>` is `file`
 * less its extension. Its chunk files sit beside it, named inside it. infra's loader requires that file under the same name rule
 * (`infra/sql/04_splats.sql`, *its LoD*), so the published interface carries
 * no second file name.
 */
export function lodUrlOf(source: SplatSource, splat: Pick<Splat, "file">): string {
  return source.lodFiles + encodeURIComponent(`${splat.file.replace(/\.[^.]*$/, "")}-lod.rad`);
}

/** The `TileStore` adapter, as `treeTiles` is for the trees. */
export function splatTiles(source: SplatSource): TileSource<Splat> {
  return {
    location: { tiles: source.tiles },
    decode: (buf, t) => decodeMvt(buf, t, source.sourceLayer, splatOf),
  };
}

/** From a Mercator point to a capture's origin, in Mercator units. */
export function mercatorDistance(splat: Pick<Splat, "lngLat">, from: MercatorPoint): number {
  const p = lngLatToMercator(splat.lngLat[0], splat.lngLat[1]);
  return Math.hypot(p.x - from.x, p.y - from.y);
}

/**
 * Every capture in a set of tiles, once each — a point in a tile's buffer
 * arrives once per covering tile — nearest the view's centre first.
 */
export function splatsIn(perTile: Splat[][], centre: MercatorPoint): Splat[] {
  const byId = new Map<string, { splat: Splat; dist: number }>();
  for (const list of perTile) {
    for (const s of list) {
      if (byId.has(s.id)) continue;
      byId.set(s.id, { splat: s, dist: mercatorDistance(s, centre) });
    }
  }
  return [...byId.values()]
    .sort((a, b) => a.dist - b.dist || a.splat.id.localeCompare(b.splat.id))
    .map((e) => e.splat);
}
