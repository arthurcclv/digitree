import { describe, expect, test } from "vitest";
import { splatPickOf, splatScansText, splatTileText } from "./splatPickText";

describe("splatPickText", () => {
  test("a probe is a tile pick, null an empty one", () => {
    const tile = { id: "T", scans: ["A"] };
    expect(splatPickOf(tile)).toEqual({ kind: "tile", tile });
    expect(splatPickOf(null)).toEqual({ kind: "empty" });
  });

  test("names the tile, or none here", () => {
    expect(splatTileText(splatPickOf({ id: "32651-352600-2770000", scans: ["A"] }))).toBe("32651-352600-2770000");
    expect(splatTileText(splatPickOf(null))).toBe("none here");
  });

  test("lists the scans in their order, joined by ', '", () => {
    expect(splatScansText({ id: "T", scans: ["B", "A"] })).toBe("B, A");
    expect(splatScansText({ id: "T", scans: ["A"] })).toBe("A");
  });

  test("unknown scans", () => {
    expect(splatScansText({ id: "T", scans: [] })).toBe("unknown");
  });
});
