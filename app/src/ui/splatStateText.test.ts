import { describe, expect, test } from "vitest";
import type { SplatStatus } from "../layers/splat";
import { splatStateText } from "./splatStateText";

// Every loaded capture drawn, unless the test says otherwise.
const status = (s: Partial<SplatStatus>): SplatStatus => ({
  state: "ready",
  known: 0,
  loaded: 0,
  loading: [],
  errors: [],
  platformBudget: null,
  platformScale: null,
  pages: null,
  refining: false,
  ...s,
  drawn: s.drawn ?? s.loaded ?? 0,
});

describe("splatStateText", () => {
  test("below the min zoom, asks to zoom in, whatever the status", () => {
    expect(splatStateText(status({ state: "loading", loading: ["a"] }), 15, 14.9)).toBe("zoom in to z15");
  });

  test("with no status or none known, says none in view", () => {
    expect(splatStateText(null, 15, 16)).toBe("none in view");
    expect(splatStateText(status({ state: "idle" }), 15, 16)).toBe("none in view");
  });

  test("names the one loading capture", () => {
    expect(splatStateText(status({ state: "loading", loading: ["a"], loaded: 2, known: 5 }), 15, 16)).toBe(
      "loading a (2/5)",
    );
  });

  test("counts several loading captures", () => {
    expect(
      splatStateText(status({ state: "loading", loading: ["a", "b", "c"], loaded: 2, known: 5 }), 15, 16),
    ).toBe("loading 3 (2/5)");
  });

  test("when ready, counts loaded and failed", () => {
    expect(splatStateText(status({ loaded: 4, known: 4 }), 15, 16)).toBe("4/4 loaded");
    expect(splatStateText(status({ loaded: 3, known: 4, errors: [{ id: "x", message: "404" }] }), 15, 16)).toBe(
      "3/4 loaded · 1 failed",
    );
  });

  test("counts the drawn only when some loaded are hidden", () => {
    expect(splatStateText(status({ loaded: 95, known: 95, drawn: 95 }), 15, 16)).toBe("95/95 loaded");
    expect(splatStateText(status({ loaded: 95, known: 95, drawn: 64 }), 15, 16)).toBe("95/95 loaded · 64 drawn");
    expect(
      splatStateText(status({ loaded: 94, known: 95, drawn: 64, errors: [{ id: "x", message: "404" }] }), 15, 16),
    ).toBe("94/95 loaded · 64 drawn · 1 failed");
  });
});
