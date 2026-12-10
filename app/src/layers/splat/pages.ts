/** The page pool's count for the current view. See *Loading indicator* in `specs/spec.md`. */
export interface PageCount {
  /** Of the wanted pages, those in the pool. */
  resident: number;
  /** The pages the view needs that the pool can hold: the first `maxPages` Spark asks for. */
  wanted: number;
}

/**
 * Count Spark's `pager.fetchPriority` against its pool. Only the first
 * `maxPages` entries can ever be held, so only those are wanted. Pure: it
 * reads nothing of Spark but what it is given.
 */
export function pageCount<T>(
  fetchPriority: readonly T[],
  maxPages: number,
  isResident: (entry: T) => boolean,
): PageCount {
  const wanted = Math.min(fetchPriority.length, maxPages);
  let resident = 0;
  for (let i = 0; i < wanted; i++) if (isResident(fetchPriority[i])) resident++;
  return { resident, wanted };
}
