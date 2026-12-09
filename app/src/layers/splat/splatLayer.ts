import * as THREE from "three";
import type { CustomRenderMethodInput } from "maplibre-gl";
import type { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { decomposeCamera, mercatorFrame, projection, ThreeLayer } from "../../lib/three";
import {
  groundFootprint,
  frameAt,
  planTiles,
  TileStore,
  type LocalFrame,
  type TileSource,
} from "../../lib/tiles";
import { placeCapture, rebased, type Anchor, type Placed } from "./frame";
import {
  SPARK_BUDGET_SCALE,
  SPARK_CONE_FOVEATE,
  SPARK_PAGE_SPLATS,
  SPARK_SORT_RADIAL,
  SPLAT_BLUR_AMOUNT,
  SPLAT_DESKTOP_BUDGET_SCALE,
  SPLAT_DESKTOP_POOL_PAGES,
  SPLAT_FETCH_HALF_M,
  SPLAT_LOD_FETCHERS,
  SPLAT_MIN_ZOOM,
  SPLAT_NATIVE_LAYER_ID,
  SPLAT_QUEUE_GRACE_MS,
  SPLAT_REQUESTED_HOLD_MS,
  SPLAT_ROOT_SHARE,
} from "./constants";
import {
  captureAt,
  lodUrlOf,
  splatsIn,
  splatTiles,
  type Splat,
  type SplatSource,
} from "./schema";
import { lodRefining, pageCount, type PageCount } from "./pages";
import { splatStatus, type SplatProbe, type SplatStatus } from "./state";
import { Residency, type Next } from "./residency";
import { makeStretch, type Stretch } from "./stretch";

type Spark = typeof import("@sparkjsdev/spark");

/** What the layer reaches outside itself; tests replace them. */
export interface SplatLayerDeps {
  /** Spark, imported on first need: ~2.6 MB that a session without captures never loads. */
  importSpark: () => Promise<Spark>;
  fetchFn: typeof fetch;
  /** The view's ground footprint, as lng/lat. */
  footprint: (map: NonNullable<ThreeSplatLayer["map"]>) => [number, number][];
  /** The tile adapter; tests decode without MVT. */
  tiles: (source: SplatSource) => TileSource<Splat>;
}

const DEFAULT_DEPS: SplatLayerDeps = {
  importSpark: () => import("@sparkjsdev/spark"),
  fetchFn: (...a) => fetch(...a),
  footprint: groundFootprint,
  tiles: splatTiles,
};

/** What the layer holds per loaded capture; `Residency` holds the rest. */
interface Drawn {
  mesh: SplatMesh;
  /** The per-axis scale, applied by Spark about the capture's origin. */
  stretch: Stretch;
}

/**
 * Gaussian splat captures, drawn with Spark on the base's renderer. The camera
 * is MapLibre's, split into view and projection by `decomposeCamera`, because
 * Spark needs view space. See `specs/spec.md`.
 *
 * No `prerender`: Spark's own GPU work runs from `SparkRenderer.onBeforeRender`,
 * inside `renderer.render`, inside `pass`.
 */
export class ThreeSplatLayer extends ThreeLayer {
  readonly id = SPLAT_NATIVE_LAYER_ID;

  onStatus: ((status: SplatStatus) => void) | null = null;

  private readonly deps: SplatLayerDeps;
  private readonly store: TileStore<{ splats: TileSource<Splat> }>;
  private readonly scene = new THREE.Scene();
  /** Its class matters to Spark; see *The camera object*. */
  private readonly camera = new THREE.PerspectiveCamera();
  private spark: Spark | null = null;
  /** The import in flight or done; cleared if it fails, so a later load tries again. */
  private sparkLoading: Promise<Spark> | null = null;
  private sparkRenderer: SparkRenderer | null = null;

  private visible = false;
  private opacity = 1;
  private minZoom = SPLAT_MIN_ZOOM;
  private snapToGround = true;
  /** Spark's LoD budget: `null` is its platform default. See *Settings*. */
  private lodSplatCount: number | null = null;
  /** Multiplies the budget: `null` is the platform's scale. See *Settings*. */
  private lodSplatScale: number | null = null;
  /** Spark's `sortRadial` and `coneFoveate`, at its defaults. See *Settings*. */
  private sortRadial = SPARK_SORT_RADIAL;
  private coneFoveate = SPARK_CONE_FOVEATE;

  /** Which captures are loaded, queued and failed. See *Which captures load*. */
  private readonly residency = new Residency<Drawn>();
  /** The frame at the view's centre at the last plan: what distances are measured from. */
  private view: LocalFrame = { origin: { x: 0, y: 0 }, metre: 1 };
  private anchor: Anchor | null = null;
  private disposed = false;
  /** The pager's count and Spark's LoD state at the last report. See *Loading indicator*. */
  private reading: PagerReading = { pages: null, refining: false };
  /** When `requested` last changed, on the monotonic clock, and the timer for the end of the hold (*The hold*). */
  private requestedChange: { count: number; at: number } | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Since when Spark has held work queued with no fetch in flight; `null` when it has not (*The queue's grace*). */
  private queuedSince: number | null = null;

  constructor(
    private readonly source: SplatSource,
    deps: Partial<SplatLayerDeps> = {},
  ) {
    super();
    this.deps = { ...DEFAULT_DEPS, ...deps };
    this.store = new TileStore({ splats: this.deps.tiles(source) }, this.deps.fetchFn);
    this.store.onChange = () => this.collect();
    // `render` sets both world matrices from `decomposeCamera`'s view; three
    // must not derive one from the other again.
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;
  }

  /**
   * The known capture whose square holds the point, and its scans; `null` for
   * none. Synchronous; fetches nothing. See *Picking a tile*.
   */
  probe(lng: number, lat: number): SplatProbe | null {
    const hit = captureAt(this.residency.knownSplats(), lng, lat, this.source.captureSizeM);
    return hit ? { id: hit.id, scans: [...hit.scans] } : null;
  }

  setVisibility(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.plan();
    this.repaint();
  }

  setOpacity(opacity: number): void {
    this.opacity = opacity;
    for (const { value } of this.residency.held()) value.mesh.opacity = opacity;
    this.repaint();
  }

  /** Spark redoes the LoD when the budget changes, on the next frame. */
  setLod(lodSplatCount: number | null, lodSplatScale: number | null): void {
    this.lodSplatCount = lodSplatCount;
    this.lodSplatScale = lodSplatScale;
    // A renderer exists only once Spark has loaded, so the platform is known.
    this.toRenderer((r) => {
      r.lodSplatCount = lodSplatCount ?? undefined;
      r.lodSplatScale = this.lodSplatScale ?? this.platform()!.budgetScale;
    });
  }

  /** This device's platform values; `null` before Spark has loaded. */
  private platform(): Platform | null {
    return this.spark ? platformOf(this.spark.isMobile()) : null;
  }

  /**
   * Spark re-sorts only when the view or its splats change, so with the camera
   * still, resetting `sortedCenter` to its initial −∞ is what makes the next
   * frame sort in the new order.
   */
  setSortRadial(sortRadial: boolean): void {
    if (sortRadial === this.sortRadial) return;
    this.sortRadial = sortRadial;
    this.toRenderer((r) => {
      r.sortRadial = sortRadial;
      r.sortedCenter.setScalar(Number.NEGATIVE_INFINITY);
    });
  }

  /** Spark redoes the LoD only when `lodDirty` is set or the view moves. */
  setConeFoveate(coneFoveate: number): void {
    if (coneFoveate === this.coneFoveate) return;
    this.coneFoveate = coneFoveate;
    this.toRenderer((r) => {
      r.coneFoveate = coneFoveate;
      r.lodDirty = true;
    });
  }

  /**
   * A setting reaches Spark's live renderer, if there is one, and a frame is
   * requested to show it. Before Spark loads, the field alone carries it to
   * `makeSparkRenderer`.
   */
  private toRenderer(apply: (renderer: SparkRenderer) => void): void {
    if (this.sparkRenderer) apply(this.sparkRenderer);
    this.repaint();
  }

  /** Re-place every held capture on its own ground or the shared one. */
  setSnapToGround(snap: boolean): void {
    if (snap === this.snapToGround) return;
    this.snapToGround = snap;
    if (this.anchor) this.replaceHeld(this.anchor);
  }

  setMinZoom(minZoom: number): void {
    this.minZoom = minZoom;
    this.plan();
    this.repaint();
  }

  protected contextChanged(renderer: THREE.WebGLRenderer): void {
    // Spark's renderer holds targets on the old context.
    this.dropSparkRenderer();
    if (this.spark) this.makeSparkRenderer(renderer);
  }

  protected attached(): void {
    this.plan();
  }

  /** The camera stopped: look up its view now, not after every source's tiles (`idle`). */
  protected viewMoved(): void {
    this.plan();
  }

  protected viewSettled(): void {
    this.rebase();
    this.plan();
    this.unloadFar();
  }

  render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const anchor = this.anchor;
    if (!anchor || !this.drawing() || !this.sparkRenderer || this.residency.held().length === 0) return;
    const { projection: p, view } = decomposeCamera(projection(args, mercatorFrame(anchor.origin, anchor.metre)));
    // Spark reads the projection and `matrixWorld`; three's renderer reads
    // `matrixWorldInverse`, which is the view itself. three's `unproject`
    // (and so `Raycaster.setFromCamera`) reads `projectionMatrixInverse`.
    this.camera.projectionMatrix.copy(p);
    this.camera.projectionMatrixInverse.copy(p).invert();
    this.camera.matrixWorldInverse.copy(view);
    this.camera.matrixWorld.copy(view).invert();
    this.pass((renderer) => renderer.render(this.scene, this.camera));
    // Spark drops an `onDirty` raised while it is still dirty from the last
    // one, which only a render clears; a new `fetchPriority` set then would
    // go unseen. Recounting after each render catches it.
    this.recountPages();
  }

  dispose(): void {
    this.disposed = true;
    this.store.dispose();
    for (const { value } of this.residency.clear()) value.mesh.dispose();
    this.dropSparkRenderer();
    super.dispose();
  }

  /** Shown, and close enough that a capture is worth its size. */
  private drawing(): boolean {
    return this.visible && (this.map?.getZoom() ?? 0) >= this.minZoom;
  }

  /**
   * Move the anchor to the view centre once the centre is past `SPLAT_REBASE_M`
   * from it (`rebased`), and re-place every capture. Only ever on a settled
   * view: the meshes' world transforms must not change while the camera moves.
   */
  private rebase(): void {
    const map = this.map;
    if (!map || !this.anchor) return;
    const c = map.getCenter();
    const next = rebased(this.anchor, c.lng, c.lat);
    if (!next) return;
    this.anchor = next;
    this.replaceHeld(next);
  }

  /** Re-place every held capture from `anchor`, and ask for a frame. */
  private replaceHeld(anchor: Anchor): void {
    for (const { splat, value } of this.residency.held()) this.apply(value, this.place(splat, anchor));
    this.repaint();
  }

  /** `placeCapture` with the ground `snapToGround` chooses. */
  private place(splat: Splat, anchor: Anchor): Placed {
    return placeCapture(splat, anchor, this.snapToGround ? splat.groundZ : this.source.sharedGroundZ);
  }

  /** Put a capture's mesh and its stretch where `placeCapture` says. */
  private apply(l: Drawn, placed: Placed): void {
    l.mesh.matrix.copy(placed.matrix);
    l.mesh.matrixWorldNeedsUpdate = true;
    l.stretch.setOrigin(placed.origin);
    // The modifier's uniform changed: Spark regenerates on a new version.
    l.mesh.updateVersion();
  }

  /** Ask the store for the view's tiles. Nothing at all while not drawing. */
  private plan(): void {
    const map = this.map;
    if (!map || !this.drawing()) return;
    const c = map.getCenter();
    this.view = frameAt(c.lng, c.lat);
    this.anchor ??= this.view;
    this.store.want(planTiles(this.view, this.deps.footprint(map), SPLAT_FETCH_HALF_M));
    this.collect();
    this.applyDrawn();
  }

  /**
   * Show the loaded captures `Residency.drawn` picks and hide the rest, and
   * ask for a frame only when a visibility changed. Otherwise every drawn
   * mesh pins a root page, the roots fill Spark's pool, and detail stops
   * loading: close up, the captures stay coarse. See *Which captures load*,
   * Drawn.
   */
  private applyDrawn(): void {
    const limit = this.drawLimit();
    if (limit === null || !this.drawing()) return;
    const nearest = this.residency.drawn(this.view, limit);
    let changed = false;
    for (const { splat, value } of this.residency.held()) {
      const visible = nearest.has(splat.id);
      if (value.mesh.visible === visible) continue;
      value.mesh.visible = visible;
      changed = true;
    }
    if (!changed) return;
    this.report();
    this.repaint();
  }

  /** Half Spark's page pool, in captures; `null` before its renderer exists. */
  private drawLimit(): number | null {
    if (!this.sparkRenderer) return null;
    return Math.floor((this.sparkRenderer.maxPagedSplats / SPARK_PAGE_SPLATS) * SPLAT_ROOT_SHARE);
  }

  /** Queue every newly seen capture, nearest first, and start the next load. */
  private collect(): void {
    const perTile = this.store.covered().map((t) => this.store.featuresOf("splats", t));
    if (this.residency.offer(splatsIn(perTile, this.view.origin))) this.report();
    this.pump();
  }

  /**
   * Unload what `Residency.settle` says is too far. Only on a settled view
   * that is drawing: a hidden layer keeps what it has, and Spark frees an
   * unrendered capture's pages itself. See *Which captures load*.
   */
  private unloadFar(): void {
    if (!this.drawing()) return;
    const { unloaded, changed } = this.residency.settle(this.view);
    for (const { value } of unloaded) this.unload(value);
    if (changed) this.report();
  }

  /**
   * Remove a capture from the scene and dispose it. Spark gives its pages back
   * to the pool at its next LoD update, once it has gone unrendered for
   * `lodCleanupTimeoutMs`; `dispose` alone does not.
   */
  private unload({ mesh }: Drawn): void {
    this.scene.remove(mesh);
    mesh.dispose();
    this.repaint();
  }

  /**
   * Start every load `Residency.next` gives, up to `SPLAT_LOAD_CONCURRENCY`
   * at once, until it says wait. Each finished load pumps again.
   */
  private pump(): void {
    if (this.disposed || !this.drawing()) return;
    let started = false;
    for (let next = this.residency.next(this.view); next; next = this.residency.next(this.view)) {
      if (next.evicted) this.unload(next.evicted.value);
      started = true;
      void this.load(next);
    }
    if (started) this.report();
  }

  /** One capture, from its `.rad` header to the scene; then the next. */
  private async load({ splat }: Next<Drawn>): Promise<void> {
    try {
      const spark = await this.ensureSpark();
      // The paged LoD tree built in infra: Spark fetches its chunks as the view
      // needs them, into a pool of fixed size. See *Level of detail*.
      const stretch = makeStretch(spark.dyno, this.place(splat, this.anchor!).axes);
      const mesh = new spark.SplatMesh({
        url: lodUrlOf(this.source, splat),
        paged: true,
        worldModifier: stretch.modifier,
      });
      await mesh.initialized;
      // Disposed, or forgotten by a settle past `SPLAT_KEEP_M` (`clear` on
      // dispose forgets it too): the mesh is not wanted.
      const loaded: Drawn = { mesh, stretch };
      if (this.disposed || !this.residency.done(splat, loaded)) {
        mesh.dispose();
      } else {
        mesh.matrixAutoUpdate = false;
        mesh.opacity = this.opacity;
        // Placed from the anchor now, which may have moved during the load.
        this.apply(loaded, this.place(splat, this.anchor!));
        // Hidden until `applyDrawn` picks it, now or, if the layer is not
        // drawing, at the next plan. Otherwise it joins visible whatever its
        // rank, and the status counts it drawn.
        mesh.visible = this.drawLimit() === null;
        this.scene.add(mesh);
        // A nearer capture may push the farthest drawn one out.
        this.applyDrawn();
      }
    } catch (e) {
      this.residency.failed(splat, e instanceof Error ? e.message : String(e));
    }
    if (this.disposed) return;
    this.report();
    this.repaint();
    this.pump();
  }

  /** Spark, imported once however many loads ask for it at once. */
  private ensureSpark(): Promise<Spark> {
    this.sparkLoading ??= this.deps.importSpark().then((spark) => {
      this.spark = spark;
      if (this.renderer && !this.sparkRenderer) this.makeSparkRenderer(this.renderer);
      // The platform budget is known from here on.
      this.report();
      return spark;
    });
    this.sparkLoading.catch(() => (this.sparkLoading = null));
    return this.sparkLoading;
  }

  private makeSparkRenderer(renderer: THREE.WebGLRenderer): void {
    const platform = this.platform()!;
    this.sparkRenderer = new this.spark!.SparkRenderer({
      renderer,
      // A sort, an LoD update or a chunk fetch finished. The only repaint the
      // layer asks for, so the map still goes idle when nothing changes. The
      // page count may have moved: report it if it did (*Loading indicator*).
      onDirty: () => {
        this.repaint();
        this.recountPages();
      },
      blurAmount: SPLAT_BLUR_AMOUNT,
      // Draw a per-view budget of splats from every capture's paged tree. The
      // pool bounds what is held; `lodCleanupTimeoutMs` stays Spark's default,
      // and is what gives an unloaded or hidden capture's pages back.
      enableLod: true,
      lodSplatCount: this.lodSplatCount ?? undefined,
      lodSplatScale: this.lodSplatScale ?? platform.budgetScale,
      // Chunk files fetched at once, across every capture. See *Level of detail*.
      numLodFetchers: SPLAT_LOD_FETCHERS,
      sortRadial: this.sortRadial,
      coneFoveate: this.coneFoveate,
      // float32 centres in the page pool: float16 striped up close.
      pagedExtSplats: true,
      ...(platform.maxPagedSplats === undefined ? {} : { maxPagedSplats: platform.maxPagedSplats }),
    });
    this.scene.add(this.sparkRenderer);
  }

  private dropSparkRenderer(): void {
    if (!this.sparkRenderer) return;
    this.scene.remove(this.sparkRenderer);
    this.sparkRenderer.dispose();
    this.sparkRenderer = null;
    // A new renderer brings a new pager: its first count starts the hold afresh.
    this.forgetPager();
  }

  private forgetPager(): void {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.requestedChange = null;
    this.queuedSince = null;
  }

  /**
   * The pager's pages for the view, `null` before the pager exists, and
   * whether Spark's LoD is still refining. Reads the pager's `fetchPriority`,
   * `maxPages`, `getSplatsChunk`, `isFetching` and `hasQueued`, and the
   * renderer's `lodDirty`, `lastLod` and `currentLod`, which Spark's exact
   * pin protects. Notes the time for the hold and the queue's grace as it
   * goes. See *Loading indicator*.
   */
  private readPager(): PagerReading {
    const renderer = this.sparkRenderer;
    const pager = renderer?.pager;
    if (!renderer || !pager) return { pages: null, refining: false };
    const now = performance.now();
    const pages = pageCount(pager.fetchPriority, pager.maxPages, ({ splats, chunk }) =>
      Boolean(pager.getSplatsChunk(splats, chunk)),
    );
    return {
      pages,
      refining: lodRefining({
        pending: this.notePending(pager.isFetching(), pager.hasQueued(), now),
        lodDirty: renderer.lodDirty,
        traversing: renderer.lastLod !== renderer.currentLod,
        holding: this.noteRequested(pages.requested, now),
      }),
    };
  }

  /**
   * Note `requested`, and answer whether the hold is on: it changed less than
   * `SPLAT_REQUESTED_HOLD_MS` ago. A change restarts the timer that recounts
   * when the hold ends, since a still view raises nothing else to report it;
   * when the timer fires the hold is over, whatever the clock reads. See
   * *The hold*.
   */
  private noteRequested(count: number, now: number): boolean {
    if (this.requestedChange?.count !== count) {
      this.requestedChange = { count, at: now };
      if (this.holdTimer !== null) clearTimeout(this.holdTimer);
      this.holdTimer = setTimeout(() => {
        this.holdTimer = null;
        this.requestedChange = { count, at: Number.NEGATIVE_INFINITY };
        if (!this.disposed) this.recountPages();
      }, SPLAT_REQUESTED_HOLD_MS);
    }
    return now - this.requestedChange.at < SPLAT_REQUESTED_HOLD_MS;
  }

  /**
   * Note the pager's work, and answer whether it is pending: a fetch in
   * flight, or work queued with no fetch in flight for less than
   * `SPLAT_QUEUE_GRACE_MS`. While anything is queued Spark marks itself dirty
   * every frame, so the recount after each render ends the grace without a
   * timer. See *The queue's grace*.
   */
  private notePending(fetching: boolean, queued: boolean, now: number): boolean {
    if (fetching || !queued) {
      this.queuedSince = null;
      return fetching;
    }
    this.queuedSince ??= now;
    return now - this.queuedSince < SPLAT_QUEUE_GRACE_MS;
  }

  /** Report if the pager's count or Spark's LoD state moved since the last report. */
  private recountPages(): void {
    const reading = this.readPager();
    if (!sameReading(this.reading, reading)) this.report(reading);
  }

  private report(reading: PagerReading = this.readPager()): void {
    if (this.disposed) return;
    this.reading = reading;
    this.onStatus?.(
      splatStatus({
        ...this.residency.counts(),
        drawn: this.residency.held().filter(({ value }) => value.mesh.visible).length,
        platformBudget: this.sparkRenderer?.defaultSplatTarget() ?? null,
        platformScale: this.platform()?.budgetScale ?? null,
        ...reading,
      }),
    );
  }
}

/**
 * What the layer gives Spark where the settings leave it to the platform, by
 * Spark's `isMobile()`. See *Level of detail*, *Settings*.
 */
interface Platform {
  /** What `lodSplatScale` `null` is. */
  budgetScale: number;
  /** The page pool, when not Spark's own default. */
  maxPagedSplats?: number;
}

/**
 * Desktop: twice Spark's pool, so the view's detail fits (1 GB at 32 B), and
 * twice its budget. Mobile keeps Spark's pool and budget, which it can afford.
 */
const platformOf = (mobile: boolean): Platform =>
  mobile
    ? { budgetScale: SPARK_BUDGET_SCALE }
    : { budgetScale: SPLAT_DESKTOP_BUDGET_SCALE, maxPagedSplats: SPLAT_DESKTOP_POOL_PAGES * SPARK_PAGE_SPLATS };

/** What the layer reads off Spark's pager and renderer. See *Loading indicator*. */
interface PagerReading {
  pages: PageCount | null;
  refining: boolean;
}

const sameReading = (a: PagerReading, b: PagerReading): boolean =>
  a.refining === b.refining && samePages(a.pages, b.pages);

const samePages = (a: PageCount | null, b: PageCount | null): boolean =>
  a === b ||
  (a !== null && b !== null && a.resident === b.resident && a.wanted === b.wanted && a.requested === b.requested);
