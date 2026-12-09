/**
 * Which captures load, unload and draw: references/load-order.md. Pure: no
 * mesh, no I/O, no three.js. The caller supplies geometry through `Geometry`,
 * so it is testable without a GL context.
 *
 * Every layer here is the one proven in a MapLibre integration: load order (B)
 * and the drawn set (C) rank by distance from the view centre only.
 */

export interface Capture {
  id: string;
}

/**
 * How far a capture is from the view. Generic over the caller's capture and
 * view types, so the same class serves a standalone ENU scene and a Web
 * Mercator map.
 */
export interface Geometry<C extends Capture, V> {
  /** Metres from the view's centre (or camera ground point) to the capture's origin. */
  distanceM(capture: C, view: V): number;
}

export interface ResidencySettings {
  /** Header loads in flight at once. */
  concurrency: number; // reference 3
  /** Loaded + loading cap. */
  maxCaptures: number; // reference 256
  /** Unload past this; must exceed the farthest a capture can be queued from. */
  keepM: number; // reference 10_000
}

export const DEFAULT_RESIDENCY_SETTINGS: ResidencySettings = {
  concurrency: 3,
  maxCaptures: 256,
  keepM: 10_000,
};

export interface Held<C, T> {
  capture: C;
  value: T;
}

export interface Next<C, T> {
  capture: C;
  /** A loaded capture displaced to make room; already forgotten, the caller disposes it. */
  evicted: Held<C, T> | null;
}

export class Residency<C extends Capture, T, V> {
  private readonly known = new Map<string, C>();
  private readonly loaded = new Map<string, Held<C, T>>();
  /** Waiting, in the order found; `next` picks from it by distance. */
  private queue: C[] = [];
  private readonly loading = new Set<string>();
  /** Forgotten while in flight: still holds a concurrency slot until it finishes. */
  private readonly dropped = new Map<string, number>();
  private readonly errors: { id: string; message: string }[] = [];
  /** Size of the last drawn set, for `counts`. */
  private drawnCount = 0;

  constructor(
    private readonly geo: Geometry<C, V>,
    private readonly settings: ResidencySettings = DEFAULT_RESIDENCY_SETTINGS,
  ) {}

  /** A: queue every capture not seen yet (dedupe by id). Whether any was new. */
  offer(captures: C[]): boolean {
    const fresh = captures.filter((c) => !this.known.has(c.id));
    for (const c of fresh) this.known.set(c.id, c);
    this.queue.push(...fresh);
    return fresh.length > 0;
  }

  /**
   * B: the next capture to load: the queued one nearest `view`, ranked against
   * `view` now (not when queued). `null` = wait.
   */
  next(view: V): Next<C, T> | null {
    if (this.loading.size + this.droppedCount() >= this.settings.concurrency) return null;
    let best = -1;
    let bestDistM = Infinity;
    this.queue.forEach((c, i) => {
      const distM = this.geo.distanceM(c, view);
      // Strict less-than: ties keep the order found.
      if (distM < bestDistM) [best, bestDistM] = [i, distM];
    });
    if (best < 0) return null;
    const capture = this.queue[best];
    let evicted: Held<C, T> | null = null;
    if (this.loaded.size + this.loading.size >= this.settings.maxCaptures) {
      let farthest: { held: Held<C, T>; distM: number } | null = null;
      for (const held of this.loaded.values()) {
        const distM = this.geo.distanceM(held.capture, view);
        if (!farthest || distM > farthest.distM) farthest = { held, distM };
      }
      if (!farthest || farthest.distM <= bestDistM) return null; // nothing farther to give up
      evicted = farthest.held;
      this.forget(evicted.capture.id);
    }
    this.queue.splice(best, 1);
    this.loading.add(capture.id);
    return { capture, evicted };
  }

  /** A load finished. `false` = forgotten meanwhile: the caller disposes `value`. */
  done(capture: C, value: T): boolean {
    if (this.loading.delete(capture.id)) {
      this.loaded.set(capture.id, { capture, value });
      return true;
    }
    this.undrop(capture.id);
    return false;
  }

  /** A load failed. It stays known, so it is not retried. */
  failed(capture: C, message: string): void {
    if (this.loading.delete(capture.id)) this.errors.push({ id: capture.id, message });
    else this.undrop(capture.id);
  }

  /** On a settled view: forget everything past `keepM`. Returns loaded ones to dispose. */
  settle(view: V): Held<C, T>[] {
    const far = (c: C) => this.geo.distanceM(c, view) > this.settings.keepM;
    const unloaded = [...this.loaded.values()].filter((h) => far(h.capture));
    for (const h of unloaded) this.forget(h.capture.id);
    for (const id of [...this.loading]) {
      const c = this.known.get(id);
      if (c && far(c)) {
        this.loading.delete(id);
        this.known.delete(id);
        this.dropped.set(id, (this.dropped.get(id) ?? 0) + 1);
      }
    }
    const farQueued = this.queue.filter(far);
    if (farQueued.length) {
      this.queue = this.queue.filter((c) => !far(c));
      for (const c of farQueued) this.known.delete(c.id);
    }
    return unloaded;
  }

  /**
   * C: the ids to draw: the `limit` loaded captures nearest `view`, every one
   * when there are no more than `limit`. View direction plays no part. Ties
   * keep load order (stable sort over the loaded map).
   */
  drawn(view: V, limit: number): Set<string> {
    const held = [...this.loaded.values()];
    const ids =
      held.length <= limit
        ? new Set(this.loaded.keys())
        : new Set(
            held
              .map((h) => ({ id: h.capture.id, distM: this.geo.distanceM(h.capture, view) }))
              .sort((p, q) => p.distM - q.distM)
              .slice(0, limit)
              .map((h) => h.id),
          );
    this.drawnCount = ids.size;
    return ids;
  }

  held(): Held<C, T>[] {
    return [...this.loaded.values()];
  }

  /** Drop everything; the loaded ones are returned for the caller to dispose. */
  clear(): Held<C, T>[] {
    const held = this.held();
    this.loaded.clear();
    this.known.clear();
    this.queue = [];
    this.loading.clear();
    this.dropped.clear();
    this.drawnCount = 0;
    return held;
  }

  counts() {
    return {
      known: this.known.size,
      queued: this.queue.length,
      loading: this.loading.size,
      loaded: this.loaded.size,
      drawn: this.drawnCount,
      errors: [...this.errors],
    };
  }

  private droppedCount(): number {
    let n = 0;
    for (const c of this.dropped.values()) n += c;
    return n;
  }

  private undrop(id: string): void {
    const c = this.dropped.get(id) ?? 0;
    if (c > 1) this.dropped.set(id, c - 1);
    else this.dropped.delete(id);
  }

  private forget(id: string): void {
    this.loaded.delete(id);
    this.known.delete(id);
  }
}
