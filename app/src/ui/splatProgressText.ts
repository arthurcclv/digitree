import type { SplatStatus } from "../layers/splat";

/**
 * The viewport's splat loading indicator: its text, or `null` when hidden
 * (*Loading indicator* in the splat spec). Pure, so `npm test` can reach it.
 */
export const splatProgressText = (
  s: SplatStatus | null,
  visible: boolean,
  minZoom: number,
  zoom: number,
): string | null => {
  if (!visible || zoom < minZoom || !s) return null;
  const pages = s.pages;
  const filling = pages !== null && pages.resident < pages.wanted;
  if (s.state !== "loading" && !filling && !s.refining) return null;
  if (!pages || pages.wanted === 0) return "Gaussian splats";
  // Floored, so it never reads 100 % while a page is missing.
  const pct = Math.floor((100 * pages.resident) / pages.wanted);
  return (
    `Gaussian splats ${pct}% · ${pages.resident}/${pages.wanted} pages` +
    // Beyond the pool: 100 % means the pool is full, not every page the view asks for.
    (pages.requested > pages.wanted ? ` · ${pages.requested} requested` : "") +
    // While pages are missing the count already says it is not done.
    (s.refining && !filling ? " · refining" : "")
  );
};
