import type { SplatProbe } from "../layers/splat";

/**
 * The splat panel's last click (*Picking a tile* in the splat spec): none yet
 * (or cleared by hiding the layer), a click on no tile, or a click on one.
 */
/** A click: on no tile, or on one. */
export type SplatClick = { kind: "empty" } | { kind: "tile"; tile: SplatProbe };
export type SplatPick = { kind: "unclicked" } | SplatClick;

export const UNCLICKED: SplatPick = { kind: "unclicked" };

/** A click's probe, `null` for no tile, as the panel's pick. */
export const splatPickOf = (p: SplatProbe | null): SplatClick => (p ? { kind: "tile", tile: p } : { kind: "empty" });

/**
 * The splat panel's Tile and Scans lines, for the last click. Pure, so
 * `npm test` can reach it.
 */
export const splatTileText = (p: SplatClick): string =>
  p.kind === "tile" ? p.tile.id : "none here";

/** Shown only with a tile: `none here` has no Scans line. */
export const splatScansText = (tile: SplatProbe): string => (tile.scans.length ? tile.scans.join(", ") : "unknown");
