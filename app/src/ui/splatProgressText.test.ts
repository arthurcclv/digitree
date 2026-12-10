import { describe, expect, test } from "vitest";
import type { PageCount, SplatStatus } from "../layers/splat";
import { splatProgressText } from "./splatProgressText";

const status = (s: Partial<SplatStatus>): SplatStatus => ({
  state: "ready",
  known: 1,
  loaded: 1,
  drawn: 1,
  loading: [],
  errors: [],
  platformBudget: null,
  platformScale: null,
  pages: null,
  refining: false,
  ...s,
});

/** Within the pool unless `requested` says otherwise. */
const pages = (resident: number, wanted: number, requested = wanted): PageCount => ({ resident, wanted, requested });

// *Loading indicator* in the splat spec.
describe("splatProgressText", () => {
  const filling = status({ pages: pages(146, 200) });

  test("hidden while the layer is off, or below the min zoom", () => {
    expect(splatProgressText(filling, false, 15, 17)).toBeNull();
    expect(splatProgressText(filling, true, 15, 14.9)).toBeNull();
    expect(splatProgressText(null, true, 15, 17)).toBeNull();
  });

  test("hidden once every wanted page is resident, nothing loads and Spark has settled", () => {
    expect(splatProgressText(status({ pages: pages(200, 200) }), true, 15, 17)).toBeNull();
    expect(splatProgressText(status({ pages: pages(128, 128, 303) }), true, 15, 17)).toBeNull();
    expect(splatProgressText(status({ pages: null }), true, 15, 17)).toBeNull();
    expect(splatProgressText(status({ state: "idle", pages: pages(0, 0) }), true, 15, 17)).toBeNull();
  });

  test("names the layer alone while loading before the pager has a count", () => {
    expect(splatProgressText(status({ state: "loading", loading: ["a"] }), true, 15, 17)).toBe("Gaussian splats");
    expect(splatProgressText(status({ state: "loading", loading: ["a"], pages: pages(0, 0) }), true, 15, 17)).toBe(
      "Gaussian splats",
    );
  });

  test("shows the percentage and the pages while pages are missing", () => {
    expect(splatProgressText(filling, true, 15, 17)).toBe("Gaussian splats 73% · 146/200 pages");
  });

  test("the percentage is floored: 199/200 reads 99%", () => {
    expect(splatProgressText(status({ pages: pages(199, 200) }), true, 15, 17)).toBe(
      "Gaussian splats 99% · 199/200 pages",
    );
  });

  test("while captures load with every wanted page in, reads 100%", () => {
    expect(splatProgressText(status({ state: "loading", loading: ["b"], pages: pages(4, 4) }), true, 15, 17)).toBe(
      "Gaussian splats 100% · 4/4 pages",
    );
  });

  // Revision 21.
  test("names the pages requested only when they are more than the pool holds", () => {
    expect(splatProgressText(status({ pages: pages(93, 128, 303) }), true, 15, 17)).toBe(
      "Gaussian splats 72% · 93/128 pages · 303 requested",
    );
    expect(splatProgressText(status({ pages: pages(93, 120, 120) }), true, 15, 17)).toBe(
      "Gaussian splats 77% · 93/120 pages",
    );
  });

  test("stays up while Spark refines with every page in, reading refining", () => {
    expect(splatProgressText(status({ refining: true, pages: pages(128, 128, 303) }), true, 15, 17)).toBe(
      "Gaussian splats 100% · 128/128 pages · 303 requested · refining",
    );
    expect(splatProgressText(status({ refining: true, pages: pages(64, 64) }), true, 15, 17)).toBe(
      "Gaussian splats 100% · 64/64 pages · refining",
    );
  });

  test("does not say refining while pages are still missing", () => {
    expect(splatProgressText(status({ refining: true, pages: pages(93, 128, 303) }), true, 15, 17)).toBe(
      "Gaussian splats 72% · 93/128 pages · 303 requested",
    );
  });
});
