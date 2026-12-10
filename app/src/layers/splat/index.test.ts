import { describe, expect, test } from "vitest";
import { DEFAULT_SPLAT_SETTINGS, SPLAT_MIN_ZOOM } from "./index";
import { splatStatus } from "./state";

describe("DEFAULT_SPLAT_SETTINGS", () => {
  test("hidden, opaque, from the layer's min zoom, at the platform's budget and scale, each tile on its own ground, Spark's sort and foveation", () => {
    expect(DEFAULT_SPLAT_SETTINGS).toEqual({
      visible: false,
      opacity: 1,
      minZoom: SPLAT_MIN_ZOOM,
      lodSplatCount: null,
      lodSplatScale: null,
      snapToGround: true,
      sortRadial: true,
      coneFoveate: 0.4,
    });
  });
});

describe("splatStatus", () => {
  const err = { id: "a", message: "HTTP 404" };
  const status = (known: number, loaded: number, loading: string[], errors: (typeof err)[], platformBudget: number | null = null) =>
    splatStatus({ known, loaded, drawn: loaded, loading, errors, platformBudget, platformScale: null, pages: null, refining: false });

  test.each([
    ["idle", 0, 0, [], []],
    ["loading", 2, 0, ["a"], []],
    ["loading", 3, 0, ["a", "b"], [err]],
    ["ready", 2, 1, [], [err]],
    ["error", 1, 0, [], [err]],
  ] as const)("%s", (state, known, loaded, loading, errors) => {
    expect(status(known, loaded, [...loading], [...errors]).state).toBe(state);
  });

  test("carries the platform budget once known", () => {
    expect(status(0, 0, [], []).platformBudget).toBeNull();
    expect(status(1, 1, [], [], 2_500_000).platformBudget).toBe(2_500_000);
  });
});
