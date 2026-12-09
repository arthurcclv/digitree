import { describe, expect, it } from "vitest";
import { DEFAULT_RESIDENCY_SETTINGS, Residency, type Geometry } from "./residency";

// A 1-D world: captures on a line, a view centred at `x`. Enough to exercise
// every rule without three.js.
interface Cap {
  id: string;
  x: number;
}
interface View {
  x: number;
}
const geo: Geometry<Cap, View> = {
  distanceM: (c, v) => Math.abs(c.x - v.x),
};
const cap = (x: number): Cap => ({ id: `c${x}`, x });
const view = (x: number): View => ({ x });

function loadAll(r: Residency<Cap, string, View>, xs: number[]): void {
  for (const x of xs) {
    r.offer([cap(x)]);
    r.done(r.next(view(0))!.capture, `m${x}`);
  }
}

describe("Residency", () => {
  it("loads the capture nearest the view centre first, whatever its direction", () => {
    const r = new Residency<Cap, string, View>(geo);
    r.offer([cap(50), cap(-10)]);
    expect(r.next(view(0))?.capture.id).toBe("c-10");
  });

  it("breaks a distance tie by the order found", () => {
    const r = new Residency<Cap, string, View>(geo);
    r.offer([cap(20), cap(-20)]);
    expect(r.next(view(0))?.capture.id).toBe("c20");
  });

  it("re-ranks against the newest view, not the order queued", () => {
    const r = new Residency<Cap, string, View>(geo);
    r.offer([cap(50), cap(-50)]);
    expect(r.next(view(-40))?.capture.id).toBe("c-50");
  });

  it("holds at most `concurrency` loads in flight", () => {
    const r = new Residency<Cap, string, View>(geo, { ...DEFAULT_RESIDENCY_SETTINGS, concurrency: 2 });
    r.offer([cap(10), cap(20), cap(30)]);
    expect(r.next(view(0))).not.toBeNull();
    expect(r.next(view(0))).not.toBeNull();
    expect(r.next(view(0))).toBeNull();
  });

  it("evicts the farthest loaded capture only when it is farther than the one due", () => {
    const r = new Residency<Cap, string, View>(geo, { ...DEFAULT_RESIDENCY_SETTINGS, maxCaptures: 1 });
    r.offer([cap(80)]);
    r.done(r.next(view(0))!.capture, "mesh80");
    r.offer([cap(90)]);
    expect(r.next(view(0))).toBeNull(); // 90 is farther than 80: wait
    r.offer([cap(10)]);
    expect(r.next(view(0))?.evicted?.value).toBe("mesh80");
  });

  it("settle returns the loaded captures past keepM, for the caller to dispose", () => {
    const r = new Residency<Cap, string, View>(geo, { ...DEFAULT_RESIDENCY_SETTINGS, keepM: 100 });
    loadAll(r, [50]);
    expect(r.settle(view(0))).toEqual([]);
    expect(r.settle(view(1000)).map((h) => h.value)).toEqual(["m50"]);
  });

  it("tells the caller to dispose a load that finished after settle forgot it, and frees its slot then", () => {
    const r = new Residency<Cap, string, View>(geo, { ...DEFAULT_RESIDENCY_SETTINGS, keepM: 100, concurrency: 1 });
    r.offer([cap(50)]);
    const n = r.next(view(0))!;
    r.settle(view(1000));
    r.offer([cap(1010)]);
    expect(r.next(view(1000))).toBeNull(); // the dropped load still holds the slot
    expect(r.done(n.capture, "mesh")).toBe(false);
    expect(r.next(view(1000))?.capture.id).toBe("c1010");
  });

  it("does not retry a failed load", () => {
    const r = new Residency<Cap, string, View>(geo);
    r.offer([cap(10)]);
    r.failed(r.next(view(0))!.capture, "404");
    r.offer([cap(10)]);
    expect(r.next(view(0))).toBeNull();
    expect(r.counts().errors).toEqual([{ id: "c10", message: "404" }]);
  });

  it("draws the `limit` loaded captures nearest the view centre, behind it or not", () => {
    const r = new Residency<Cap, string, View>(geo);
    loadAll(r, [-20, 10, 30, 60]);
    expect([...r.drawn(view(0), 2)].sort()).toEqual(["c-20", "c10"]);
    expect(r.counts().drawn).toBe(2);
  });

  it("draws every loaded capture when there are no more than `limit`", () => {
    const r = new Residency<Cap, string, View>(geo);
    loadAll(r, [-500, 900]);
    expect([...r.drawn(view(0), 2)].sort()).toEqual(["c-500", "c900"]);
  });

  it("breaks a drawn-set distance tie by load order", () => {
    const r = new Residency<Cap, string, View>(geo);
    loadAll(r, [20, -20]);
    expect([...r.drawn(view(0), 1)]).toEqual(["c20"]);
  });
});
