import type { PageCount } from "./pages";

/** A clicked tile, by `probe`. See *Picking a tile* in `specs/spec.md`. */
export interface SplatProbe {
  id: string;
  /** Most voxels won first; `[]` when unknown. */
  scans: string[];
}

/** What the host shows about the captures. See *The mount* in `specs/spec.md`. */
export interface SplatStatus {
  state: "idle" | "loading" | "ready" | "error";
  /** Captures found in the fetched tiles. */
  known: number;
  loaded: number;
  /** Of the loaded, how many are drawn: the nearest, up to 0.3 of the page pool (*Drawn*). */
  drawn: number;
  /** The ids of the captures loading now, in the order they started. */
  loading: string[];
  errors: { id: string; message: string }[];
  /** Spark's own LoD budget for this device, once Spark has loaded. */
  platformBudget: number | null;
  /** What `lodSplatScale` `null` is on this device, once Spark has loaded (*Settings*). */
  platformScale: number | null;
  /** The page pool's count for the view (*Loading indicator*); `null` before Spark's pager exists. */
  pages: PageCount | null;
  /** Spark's LoD not yet settled (*Loading indicator*, Refining); `false` before the pager exists. */
  refining: boolean;
}

/**
 * `idle`: no capture known yet. `loading`: at least one is loading. `ready`: at least
 * one drawn and none loading. `error`: every known capture failed.
 */
export function splatStatus(counts: Omit<SplatStatus, "state">): SplatStatus {
  const { known, loading, errors } = counts;
  const state =
    loading.length > 0 ? "loading" : known === 0 ? "idle" : errors.length === known ? "error" : "ready";
  return { state, ...counts };
}
