/**
 * SparkRenderer options from platform x priority. This table is the one copy of
 * the presets; references/config-matrix.md explains each option and the rules
 * for adjusting a row. Values are starting points; measure with the console
 * probe in references/diagnostics.md. Checked against @sparkjsdev/spark 2.4.0.
 */
type Spark = typeof import("@sparkjsdev/spark");

export type Priority = "quality" | "balanced" | "memory";
export type Platform = "desktop" | "android" | "ios" | "xr";

/** Splats per page (one `.radc` chunk). */
export const PAGE_SPLATS = 65_536;

/** Share of the pool the drawn meshes' root pages may take (references/load-order.md). */
export const ROOT_SHARE = 0.5;

export interface Preset {
  pages: number;
  lodSplatScale: number;
  pagedExtSplats: boolean;
  lodRenderScale: number;
  numLodFetchers: number;
  lodCleanupTimeoutMs: number;
  coneFoveate: number;
  behindFoveate: number;
}

// prettier-ignore
export const PRESETS: Record<Platform, Record<Priority, Preset>> = {
  desktop: {
    quality:  { pages: 512, lodSplatScale: 3,   pagedExtSplats: true,  lodRenderScale: 1,   numLodFetchers: 4, lodCleanupTimeoutMs: 5000, coneFoveate: 0.4, behindFoveate: 0.2 },
    balanced: { pages: 256, lodSplatScale: 2,   pagedExtSplats: true,  lodRenderScale: 1,   numLodFetchers: 4, lodCleanupTimeoutMs: 3000, coneFoveate: 0.4, behindFoveate: 0.2 },
    memory:   { pages: 128, lodSplatScale: 1,   pagedExtSplats: true,  lodRenderScale: 1.5, numLodFetchers: 4, lodCleanupTimeoutMs: 3000, coneFoveate: 0.4, behindFoveate: 0.1 },
  },
  android: {
    quality:  { pages: 192, lodSplatScale: 1.5, pagedExtSplats: true,  lodRenderScale: 1,   numLodFetchers: 4, lodCleanupTimeoutMs: 3000, coneFoveate: 0.4, behindFoveate: 0.2 },
    balanced: { pages: 128, lodSplatScale: 1,   pagedExtSplats: true,  lodRenderScale: 1.5, numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
    memory:   { pages: 96,  lodSplatScale: 1,   pagedExtSplats: false, lodRenderScale: 2,   numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
  },
  ios: {
    quality:  { pages: 128, lodSplatScale: 1.5, pagedExtSplats: true,  lodRenderScale: 1,   numLodFetchers: 4, lodCleanupTimeoutMs: 3000, coneFoveate: 0.4, behindFoveate: 0.2 },
    balanced: { pages: 96,  lodSplatScale: 1,   pagedExtSplats: true,  lodRenderScale: 1.5, numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
    memory:   { pages: 64,  lodSplatScale: 1,   pagedExtSplats: false, lodRenderScale: 2,   numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
  },
  xr: {
    quality:  { pages: 128, lodSplatScale: 1,   pagedExtSplats: false, lodRenderScale: 1.5, numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
    balanced: { pages: 128, lodSplatScale: 1,   pagedExtSplats: false, lodRenderScale: 1.5, numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
    memory:   { pages: 128, lodSplatScale: 1,   pagedExtSplats: false, lodRenderScale: 2,   numLodFetchers: 3, lodCleanupTimeoutMs: 3000, coneFoveate: 0.3, behindFoveate: 0.1 },
  },
};

/** The platform as Spark itself sees it (the same checks pick Spark's defaults). */
export function detectPlatform(spark: Spark): Platform {
  if (spark.isOculus() || spark.isVisionPro()) return "xr";
  if (spark.isIos()) return "ios";
  if (spark.isAndroid() || spark.isMobile()) return "android";
  return "desktop";
}

/** Options to spread into `new SparkRenderer({ renderer, ...sparkOptions(...) })`. */
export function sparkOptions(spark: Spark, opts: { priority: Priority; platform?: Platform }) {
  const p = PRESETS[opts.platform ?? detectPlatform(spark)][opts.priority];
  return {
    enableLod: true,
    maxPagedSplats: p.pages * PAGE_SPLATS,
    lodSplatScale: p.lodSplatScale,
    pagedExtSplats: p.pagedExtSplats,
    lodRenderScale: p.lodRenderScale, // ignored unless the camera is a PerspectiveCamera / OrthographicCamera
    numLodFetchers: p.numLodFetchers,
    lodCleanupTimeoutMs: p.lodCleanupTimeoutMs,
    coneFoveate: p.coneFoveate,
    behindFoveate: p.behindFoveate,
    blurAmount: 0.3, // captures trained anti-aliased; 0 only for non-AA training
  };
}

/** Drawn-mesh cap, read from the renderer's actual pool; at least 1. */
export function drawLimitOf(sparkRenderer: { maxPagedSplats: number }, rootShare = ROOT_SHARE): number {
  return Math.max(1, Math.floor((sparkRenderer.maxPagedSplats / PAGE_SPLATS) * rootShare));
}
