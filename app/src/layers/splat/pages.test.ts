import { describe, expect, test } from "vitest";
import { pageCount } from "./pages";

// *Loading indicator* in the spec.
describe("pageCount", () => {
  const entries = (n: number) => Array.from({ length: n }, (_, i) => ({ chunk: i }));

  test("an empty list wants nothing", () => {
    expect(pageCount([], 128, () => true)).toEqual({ resident: 0, wanted: 0 });
  });

  test("counts the resident entries among the wanted", () => {
    const held = new Set([0, 2, 3]);
    expect(pageCount(entries(5), 128, (e) => held.has(e.chunk))).toEqual({ resident: 3, wanted: 5 });
  });

  test("none resident, and all resident", () => {
    expect(pageCount(entries(4), 128, () => false)).toEqual({ resident: 0, wanted: 4 });
    expect(pageCount(entries(4), 128, () => true)).toEqual({ resident: 4, wanted: 4 });
  });

  test("only the first maxPages entries are wanted, and only they count as resident", () => {
    // Entries past the pool are never fetched; one resident there does not count.
    expect(pageCount(entries(10), 6, (e) => e.chunk >= 4)).toEqual({ resident: 2, wanted: 6 });
  });
});
