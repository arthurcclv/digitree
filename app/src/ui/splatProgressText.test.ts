import { describe, expect, test } from "vitest";
import type { SplatStatus } from "../layers/splat";
import { splatProgressText } from "./splatProgressText";

const status = (s: Partial<SplatStatus>): SplatStatus => ({
  state: "ready",
  known: 1,
  loaded: 1,
  drawn: 1,
  loading: [],
  errors: [],
  platformBudget: null,
  pages: null,
  ...s,
});

// *Loading indicator* in the splat spec.
describe("splatProgressText", () => {
  const filling = status({ pages: { resident: 146, wanted: 200 } });

  test("hidden while the layer is off, or below the min zoom", () => {
    expect(splatProgressText(filling, false, 15, 17)).toBeNull();
    expect(splatProgressText(filling, true, 15, 14.9)).toBeNull();
    expect(splatProgressText(null, true, 15, 17)).toBeNull();
  });

  test("hidden once every wanted page is resident and nothing loads", () => {
    expect(splatProgressText(status({ pages: { resident: 200, wanted: 200 } }), true, 15, 17)).toBeNull();
    expect(splatProgressText(status({ pages: null }), true, 15, 17)).toBeNull();
    expect(splatProgressText(status({ state: "idle", pages: { resident: 0, wanted: 0 } }), true, 15, 17)).toBeNull();
  });

  test("names the layer alone while loading before the pager has a count", () => {
    expect(splatProgressText(status({ state: "loading", loading: ["a"] }), true, 15, 17)).toBe("Gaussian splats");
    expect(
      splatProgressText(status({ state: "loading", loading: ["a"], pages: { resident: 0, wanted: 0 } }), true, 15, 17),
    ).toBe("Gaussian splats");
  });

  test("shows the percentage and the pages while pages are missing", () => {
    expect(splatProgressText(filling, true, 15, 17)).toBe("Gaussian splats 73% · 146/200 pages");
  });

  test("the percentage is floored: 199/200 reads 99%", () => {
    expect(splatProgressText(status({ pages: { resident: 199, wanted: 200 } }), true, 15, 17)).toBe(
      "Gaussian splats 99% · 199/200 pages",
    );
  });

  test("while captures load with every wanted page in, reads 100%", () => {
    expect(
      splatProgressText(status({ state: "loading", loading: ["b"], pages: { resident: 4, wanted: 4 } }), true, 15, 17),
    ).toBe("Gaussian splats 100% · 4/4 pages");
  });
});
