import { describe, expect, test } from "vitest";
import { frameAt, metreInMercator } from "../../lib/tiles";
import { SPLAT_KEEP_M, SPLAT_LOAD_CONCURRENCY, SPLAT_MAX_CAPTURES } from "./constants";
import { Residency, type View } from "./residency";
import type { Splat } from "./schema";

const LAT = 25.0386;
const LNG = 121.5385;
/** Degrees of longitude per metre, here, as the map measures it (Mercator x is lng / 360). */
const DEG_PER_M = 360 * metreInMercator(LAT);

/** A capture `m` metres east of (LNG, LAT). */
const at = (id: string, m: number): Splat => ({
  id,
  file: `${id}.ply`,
  lngLat: [LNG + m * DEG_PER_M, LAT],
  groundZ: 0,
  headingDeg: 0,
  scale: 1,
  bytes: 1,
  scans: [],
});

/** The view centred `m` metres east of (LNG, LAT). */
const viewAt = (m: number): View => frameAt(LNG + m * DEG_PER_M, LAT);

/** Load everything that is due, in order; the ids loaded. */
function drain(r: Residency<string>, view: View): string[] {
  const ids: string[] = [];
  for (let n = r.next(view); n; n = r.next(view)) {
    r.done(n.splat, `mesh:${n.splat.id}`);
    ids.push(n.splat.id);
  }
  return ids;
}

describe("Residency", () => {
  test("queues each capture once, and says whether any was new", () => {
    const r = new Residency<string>();
    expect(r.offer([at("a", 0), at("b", 5)])).toBe(true);
    expect(r.offer([at("b", 5), at("a", 0)])).toBe(false);
    expect(r.counts()).toMatchObject({ known: 2, loaded: 0, loading: [] });
    expect(drain(r, viewAt(0))).toEqual(["a", "b"]);
  });

  test("gives the queued capture nearest the view it is given, whenever it was offered", () => {
    const r = new Residency<string>();
    // Offered for a view at 0: nearest first, as `splatsIn` orders them.
    r.offer([at("a", 0), at("b", 50), at("c", 100)]);
    // The view moved east, and its own capture is found after them.
    r.offer([at("d", 1000)]);
    expect(drain(r, viewAt(1000))).toEqual(["d", "c", "b", "a"]);
  });

  test("equal distances keep the order offered", () => {
    const r = new Residency<string>();
    r.offer([at("x", 10), at("near", 5), at("y", 10), at("z", 10)]);
    expect(drain(r, viewAt(0))).toEqual(["near", "x", "y", "z"]);
  });

  test("loads up to SPLAT_LOAD_CONCURRENCY at once, and they may finish in any order", () => {
    expect(SPLAT_LOAD_CONCURRENCY).toBe(3);
    const r = new Residency<string>();
    r.offer([at("a", 0), at("b", 5), at("c", 10), at("d", 15)]);
    const started = [r.next(viewAt(0))!, r.next(viewAt(0))!, r.next(viewAt(0))!].map((n) => n.splat);
    expect(started.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(r.counts().loading).toEqual(["a", "b", "c"]);
    expect(r.next(viewAt(0))).toBeNull();
    r.done(started[1], "mesh:b");
    expect(r.counts().loading).toEqual(["a", "c"]);
    expect(r.next(viewAt(0))!.splat.id).toBe("d");
    expect(r.counts().loading).toEqual(["a", "c", "d"]);
    r.failed(started[2], "404");
    expect(r.counts().loading).toEqual(["a", "d"]);
  });

  test("a capture still loading counts toward SPLAT_MAX_CAPTURES and is never evicted", () => {
    const r = new Residency<string>();
    const row = Array.from({ length: SPLAT_MAX_CAPTURES }, (_, i) => at(`c${String(i).padStart(3, "0")}`, i * 5));
    r.offer(row);
    // All but the farthest loaded; the farthest is loading.
    for (let i = 0; i < SPLAT_MAX_CAPTURES - 1; i++) r.done(r.next(viewAt(0))!.splat, "mesh");
    const loading = r.next(viewAt(0))!;
    expect(loading.splat.id).toBe(row.at(-1)!.id);
    // From beyond the east end a newcomer is nearest of all, and the cap is
    // full: it evicts the farthest *loaded* (c000), not the one loading.
    r.offer([at("new", SPLAT_MAX_CAPTURES * 5 + 100)]);
    const next = r.next(viewAt(SPLAT_MAX_CAPTURES * 5 + 100))!;
    expect(next.splat.id).toBe("new");
    expect(next.evicted!.splat.id).toBe("c000");
    expect(r.counts().loading).toEqual([row.at(-1)!.id, "new"]);
  });

  test("keeps a failed capture known, so it is not retried, and counts it", () => {
    const r = new Residency<string>();
    r.offer([at("a", 0)]);
    r.failed(r.next(viewAt(0))!.splat, "404");
    expect(r.counts()).toEqual({ known: 1, loaded: 0, loading: [], errors: [{ id: "a", message: "404" }] });
    expect(r.offer([at("a", 0)])).toBe(false);
    expect(r.next(viewAt(0))).toBeNull();
  });

  test("past SPLAT_MAX_CAPTURES a nearer capture evicts the farthest, and a farther one waits", () => {
    const r = new Residency<string>();
    const row = Array.from({ length: SPLAT_MAX_CAPTURES + 1 }, (_, i) => at(`c${String(i).padStart(3, "0")}`, i * 5));
    r.offer(row);
    // From the west end the last is the farthest: it waits.
    expect(drain(r, viewAt(0))).toEqual(row.slice(0, SPLAT_MAX_CAPTURES).map((s) => s.id));
    expect(r.next(viewAt(0))).toBeNull();
    // From the east end it is the nearest, and the first is the farthest.
    const next = r.next(viewAt(SPLAT_MAX_CAPTURES * 5))!;
    expect(next.splat.id).toBe(row.at(-1)!.id);
    expect(next.evicted).toEqual({ splat: row[0], value: "mesh:c000" });
    r.done(next.splat, "mesh");
    expect(r.held().map((h) => h.splat.id).sort()).toEqual(row.slice(1).map((s) => s.id));
    // The evicted one is forgotten, so its tile finds it again.
    expect(r.offer([row[0]])).toBe(true);
  });

  test("a whole mosaic of 64 tiles, 100 m apart, loads with none evicted", () => {
    const r = new Residency<string>();
    const tiles = Array.from({ length: 64 }, (_, i) => at(`t${String(i).padStart(2, "0")}`, i * 100));
    r.offer(tiles);
    const loaded: string[] = [];
    for (let n = r.next(viewAt(3200)); n; n = r.next(viewAt(3200))) {
      expect(n.evicted).toBeNull();
      r.done(n.splat, "mesh");
      loaded.push(n.splat.id);
    }
    expect(loaded.sort()).toEqual(tiles.map((t) => t.id));
  });

  test("settle forgets loaded and queued captures past SPLAT_KEEP_M, and keeps the rest", () => {
    const r = new Residency<string>();
    r.offer([at("near", 0), at("loadedFar", 50)]);
    drain(r, viewAt(0));
    r.offer([at("queuedFar", 100)]);
    expect(r.settle(viewAt(-SPLAT_KEEP_M + 100))).toEqual({ unloaded: [], changed: false });
    const { unloaded, changed } = r.settle(viewAt(-SPLAT_KEEP_M + 20));
    expect(changed).toBe(true);
    expect(unloaded).toEqual([{ splat: at("loadedFar", 50), value: "mesh:loadedFar" }]);
    expect(r.counts()).toMatchObject({ known: 1, loaded: 1 });
    expect(r.offer([at("loadedFar", 50), at("queuedFar", 100)])).toBe(true);
  });

  test("a queued capture alone past SPLAT_KEEP_M is a change, with nothing to unload", () => {
    const r = new Residency<string>();
    r.offer([at("far", SPLAT_KEEP_M + 10)]);
    expect(r.settle(viewAt(0))).toEqual({ unloaded: [], changed: true });
    expect(r.counts().known).toBe(0);
  });

  test("settle forgets a loading capture past SPLAT_KEEP_M; its done says unwanted, and it holds its slot until then", () => {
    const r = new Residency<string>();
    const far = at("far", 0);
    r.offer([far, at("b", 5), at("c", 10), at("d", 15)]);
    const started = [r.next(viewAt(0))!, r.next(viewAt(0))!, r.next(viewAt(0))!].map((n) => n.splat.id);
    expect(started).toEqual(["far", "b", "c"]);

    // A view past SPLAT_KEEP_M from all of them: each loading one is forgotten.
    const away = viewAt(SPLAT_KEEP_M + 100);
    expect(r.settle(away).changed).toBe(true);
    expect(r.counts()).toMatchObject({ known: 0, loaded: 0, loading: [] });
    // Their requests are still in flight, so no slot is free.
    r.offer([at("e", SPLAT_KEEP_M + 100)]);
    expect(r.next(away)).toBeNull();

    // Finishing frees the slot, and the result is not wanted.
    expect(r.done(far, "mesh:far")).toBe(false);
    expect(r.counts().loaded).toBe(0);
    expect(r.next(away)!.splat.id).toBe("e");

    // A late failure records no error.
    r.failed(at("b", 5), "404");
    expect(r.counts().errors).toEqual([]);
  });

  test("a capture found again while its dropped load is in flight keeps exactly one result", () => {
    const r = new Residency<string>();
    const a = at("a", 0);
    r.offer([a]);
    r.next(viewAt(0));
    r.settle(viewAt(SPLAT_KEEP_M + 100));
    r.offer([a]);
    expect(r.next(viewAt(0))!.splat.id).toBe("a");
    // Whichever finishes first is kept; the other is not.
    expect([r.done(a, "first"), r.done(a, "second")]).toEqual([true, false]);
    expect(r.counts()).toMatchObject({ known: 1, loaded: 1, loading: [] });
    // Both slots are free again.
    r.offer([at("b", 1), at("c", 2), at("d", 3)]);
    expect([r.next(viewAt(0)), r.next(viewAt(0)), r.next(viewAt(0))].every(Boolean)).toBe(true);
  });

  test("clear returns what was loaded and forgets everything", () => {
    const r = new Residency<string>();
    r.offer([at("a", 0), at("b", 5), at("c", 10)]);
    r.done(r.next(viewAt(0))!.splat, "mesh:a");
    r.next(viewAt(0));
    expect(r.clear()).toEqual([{ splat: at("a", 0), value: "mesh:a" }]);
    expect(r.counts()).toMatchObject({ known: 0, loaded: 0, loading: [] });
    expect(r.next(viewAt(0))).toBeNull();
  });

  describe("drawn", () => {
    test("every loaded capture when there are no more than the limit", () => {
      const r = new Residency<string>();
      r.offer([at("a", 0), at("b", 500), at("c", 900)]);
      drain(r, viewAt(0));
      expect([...r.drawn(viewAt(0), 3)].sort()).toEqual(["a", "b", "c"]);
      expect([...r.drawn(viewAt(0), 10)].sort()).toEqual(["a", "b", "c"]);
    });

    test("otherwise the limit nearest the view, and a different view draws a different set", () => {
      const r = new Residency<string>();
      r.offer([at("a", 0), at("b", 100), at("c", 200), at("d", 300)]);
      drain(r, viewAt(0));
      expect([...r.drawn(viewAt(0), 2)].sort()).toEqual(["a", "b"]);
      expect([...r.drawn(viewAt(300), 2)].sort()).toEqual(["c", "d"]);
    });

    test("ties keep the order the captures finished loading in", () => {
      const r = new Residency<string>();
      // Two captures at the same point: the same distance to the last bit.
      r.offer([at("x", 10), at("y", 10)]);
      const first = r.next(viewAt(0))!;
      const second = r.next(viewAt(0))!;
      // The second started finishes first, so it wins the tie.
      r.done(second.splat, "second");
      r.done(first.splat, "first");
      expect([...r.drawn(viewAt(0), 1)]).toEqual([second.splat.id]);
    });

    test("never a capture queued or still loading", () => {
      const r = new Residency<string>();
      r.offer([at("near", 0), at("far", 500)]);
      const n = r.next(viewAt(500))!; // far, nearest that view
      expect(n.splat.id).toBe("far");
      const m = r.next(viewAt(500))!;
      r.done(n.splat, "far");
      expect([...r.drawn(viewAt(0), 1)]).toEqual(["far"]);
      r.done(m.splat, "near");
      expect([...r.drawn(viewAt(0), 1)]).toEqual(["near"]);
    });

    test("a 95-tile mosaic with a limit of 64 draws the 64 nearest its centre", () => {
      // 10 × 10 tiles 100 m apart, less the last row's 5 easternmost: 95.
      const DEG_LAT_PER_M = DEG_PER_M * Math.cos((LAT * Math.PI) / 180);
      const tiles: { splat: Splat; x: number; y: number }[] = [];
      for (let row = 0; row < 10; row++)
        for (let col = 0; col < 10; col++) {
          if (row === 9 && col >= 5) continue;
          const [x, y] = [col * 100, row * 100];
          tiles.push({ splat: { ...at(`t${row}${col}`, x), lngLat: [LNG + x * DEG_PER_M, LAT + y * DEG_LAT_PER_M] }, x, y });
        }
      expect(tiles).toHaveLength(95);
      const r = new Residency<string>();
      r.offer(tiles.map((t) => t.splat));
      const centre = frameAt(LNG + 450 * DEG_PER_M, LAT + 450 * DEG_LAT_PER_M);
      drain(r, centre);
      const drawn = r.drawn(centre, 64);
      expect(drawn.size).toBe(64);
      // In grid metres; 1 m of slack for the Mercator scale changing over 900 m.
      const dist = ({ x, y }: { x: number; y: number }) => Math.hypot(x - 450, y - 450);
      const farthestDrawn = Math.max(...tiles.filter((t) => drawn.has(t.splat.id)).map(dist));
      const nearestHidden = Math.min(...tiles.filter((t) => !drawn.has(t.splat.id)).map(dist));
      expect(farthestDrawn).toBeLessThanOrEqual(nearestHidden + 1);
    });
  });
});
