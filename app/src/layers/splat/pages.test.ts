import { describe, expect, test } from "vitest";
import { lodRefining, pageCount } from "./pages";

// *Loading indicator* in the spec.
describe("pageCount", () => {
  const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ chunk: i }));

  test("an empty list wants nothing", () => {
    expect(pageCount([], 128, () => true)).toEqual({ resident: 0, wanted: 0, requested: 0 });
  });

  test("counts the resident entries among the wanted", () => {
    const held = new Set([0, 2, 3]);
    expect(pageCount(entries(5), 128, (e) => held.has(e.chunk))).toEqual({ resident: 3, wanted: 5, requested: 5 });
  });

  test("none resident, and all resident", () => {
    expect(pageCount(entries(4), 128, () => false)).toEqual({ resident: 0, wanted: 4, requested: 4 });
    expect(pageCount(entries(4), 128, () => true)).toEqual({ resident: 4, wanted: 4, requested: 4 });
  });

  test("requested is the whole list, the pool aside", () => {
    expect(pageCount(entries(303), 128, () => true)).toEqual({ resident: 128, wanted: 128, requested: 303 });
  });

  test("only the first maxPages entries are wanted, and only they count as resident", () => {
    // Entries past the pool are never fetched; one resident there does not count.
    expect(pageCount(entries(10), 6, (e) => e.chunk >= 4)).toEqual({ resident: 2, wanted: 6, requested: 10 });
  });
});

// *Loading indicator*, Refining, in the spec.
describe("lodRefining", () => {
  const idle = { pending: false, lodDirty: false, traversing: false, holding: false };

  test("settled when the pager is idle and no traversal is due or running", () => {
    expect(lodRefining(idle)).toBe(false);
  });

  test("refining for each of a pending pager, a traversal due, one running, and the hold", () => {
    expect(lodRefining({ ...idle, pending: true })).toBe(true);
    expect(lodRefining({ ...idle, lodDirty: true })).toBe(true);
    expect(lodRefining({ ...idle, traversing: true })).toBe(true);
    expect(lodRefining({ ...idle, holding: true })).toBe(true);
  });
});
