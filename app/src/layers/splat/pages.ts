/** The page pool's count for the current view. See *Loading indicator* in `specs/spec.md`. */
export interface PageCount {
  /** Of the wanted pages, those in the pool. */
  resident: number;
  /** The pages the view needs that the pool can hold: the first `maxPages` Spark asks for. */
  wanted: number;
  /** Every page Spark asks for, the pool's size aside. */
  requested: number;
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
  return { resident, wanted, requested: fetchPriority.length };
}

/** What Spark's LoD is doing, read off its pager and renderer by the layer. */
export interface LodActivity {
  /** The pager fetching, or holding work for Spark within the queue's grace. */
  pending: boolean;
  /** A traversal due (`sparkRenderer.lodDirty`). */
  lodDirty: boolean;
  /** A traversal running (`lastLod !== currentLod`). */
  traversing: boolean;
  /** `requested` changed less than `SPLAT_REQUESTED_HOLD_MS` ago (*The hold*). */
  holding: boolean;
}

/**
 * Whether Spark's LoD has not settled: after the last page arrives, the
 * picture keeps changing until the traversals drawing from it finish. See
 * *Loading indicator*, Refining.
 */
export const lodRefining = ({ pending, lodDirty, traversing, holding }: LodActivity): boolean =>
  pending || lodDirty || traversing || holding;
