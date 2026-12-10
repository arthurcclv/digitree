import type { SplatSettings, SplatStatus } from "../layers/splat";

/** What the panel needs of the status: the device's platform values, `null` before Spark has loaded. */
type Platform = Pick<SplatStatus, "platformBudget" | "platformScale">;

/** A splat count as the panel shows it: `2.5 M`, `750 k`. */
const splatCountText = (n: number): string =>
  n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)} M` : `${Math.round(n / 1000)} k`;

/**
 * The splat panel's "Drawn per frame" line (*Settings* in the splat spec):
 * (count, or its platform default) × (scale, or its platform's), with
 * `auto` for a platform value not yet known. Pure, so `npm test` can reach it.
 */
export const splatBudgetText = (s: SplatSettings, platform: Platform | null): string => {
  const base = s.lodSplatCount ?? platform?.platformBudget ?? null;
  const factor = s.lodSplatScale ?? platform?.platformScale ?? null;
  const scale = `× ${factor === null ? "auto" : factor.toFixed(2)}`;
  return base === null || factor === null
    ? `${base === null ? "auto" : splatCountText(base)} ${scale}`
    : `${splatCountText(base)} ${scale} = ${splatCountText(base * factor)}`;
};

/**
 * The "Budget scale" slider's value. The slider needs a number before Spark
 * has said what `null` is on this device, so it shows Spark's own, 1, until
 * then.
 */
export const splatScaleShown = (s: SplatSettings, platform: Platform | null): number =>
  s.lodSplatScale ?? platform?.platformScale ?? 1;
