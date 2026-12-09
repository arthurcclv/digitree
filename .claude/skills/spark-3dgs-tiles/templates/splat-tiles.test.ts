import { describe, expect, it } from "vitest";
import { featureOf, tileOf, wgs84MetresPerDegree } from "./splat-tiles";

// The example feature from references/tile-server-contract.md, with sample scan names.
const props = {
  splat_id: "32651-351900-2770400",
  file: "32651-351900-2770400.ply",
  bytes: 2271707,
  lng: 121.53244597189193,
  lat: 25.042442011638826,
  ground_z: 25.258,
  heading_deg: 359.378662109375,
  scale: 1.0001293420791626,
  scans: "KY0917A;KY0917C",
};

describe("featureOf", () => {
  it("reads a valid feature", () => {
    expect(featureOf(props)).toMatchObject({ splat_id: props.splat_id, scans: "KY0917A;KY0917C" });
  });

  it("treats a missing `scans` as unknown, not invalid", () => {
    const { scans: _, ...rest } = props;
    expect(featureOf(rest)?.scans).toBe("");
  });

  it.each([
    ["no id", { splat_id: "" }],
    ["a path in file", { file: "a/b.ply" }],
    ["a non-finite lng", { lng: Number.NaN }],
    ["a zero scale", { scale: 0 }],
    ["a numeric scans", { scans: 3 }],
  ])("rejects %s", (_, bad) => {
    expect(featureOf({ ...props, ...bad })).toBeNull();
  });
});

describe("tileOf", () => {
  it("finds the z14 index tile of the example feature", () => {
    expect(tileOf(props.lng, props.lat, 14)).toEqual({ x: 13723, y: 7014 });
  });
});

describe("wgs84MetresPerDegree", () => {
  it("gives ~110.57 km per degree of latitude at the equator, ~111.69 km at the pole", () => {
    expect(wgs84MetresPerDegree(0).metresPerDegLat).toBeCloseTo(110574, 0);
    expect(wgs84MetresPerDegree(90).metresPerDegLat).toBeCloseTo(111694, 0);
  });

  it("gives ~111.32 km per degree of longitude at the equator", () => {
    expect(wgs84MetresPerDegree(0).metresPerDegLng).toBeCloseTo(111319.5, 0);
  });
});
