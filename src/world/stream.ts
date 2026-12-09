import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { TileRecorder, replay, replaySteps, type Op, type Shared, type TileTag } from './tilerecord';
import { pageSearch } from './flags';

// Tile streaming. The world is a grid of square tiles; each tile has three
// layers that load and unload on their own:
//   - "horizon": coarse ground and big landmarks (buildings), out to the
//                fog distance so the skyline doesn't change. Hidden where
//                the detailed ground of the "far" layer has loaded.
//   - "far":     detailed ground, roads, paths, carparks.
//   - "near":    the expensive detail and everything solid (trees, grass,
//                furniture, colliders). Kept within the smallest radius.
// Builders are generator functions that yield between steps, so a tile is
// built a slice at a time inside a per-frame time budget, never in one hitch.
// Everything a tile makes is generated from global shape functions and a
// per-tile seed, so a tile rebuilt later is identical.

export const TILE = 200;

const CLONE_RECORDS = /[?&]clonerec\b/.test(pageSearch());

/**
 * Where a course's tiles are built in a background worker (plan "Build the
 * map in the background", step 2): ask it for a tile layer by id, or tell
 * it a tile asked for is no longer wanted. Its answer, the tile's record,
 * comes back through TileStreamer.receive.
 */
export interface Remote {
  ask(id: number, layer: Layer, i: number, j: number): void;
  drop(id: number): void;
}
/** Tiles asked of the worker at once: the next is asked as one comes back, so it is never idle and never far ahead of what is wanted. */
export const IN_FLIGHT = 2;
/** A record from the worker is made real in slices of about this long, a few a frame. */
export const REPLAY_SLICE_MS = 4;

export interface TileKit {
  /**
   * Add a mesh (or other object) that belongs to this tile layer. Horizon
   * ground passes `coverable` so it hides under the detailed ground.
   */
  add(o: THREE.Object3D, coverable?: boolean): void;
  /** A geometry made for this tile alone, freed when the tile unloads. */
  own<T extends THREE.BufferGeometry>(g: T): T;
  /** A fixed physics body for this tile layer, removed when it unloads. */
  body(desc?: RAPIER_NS.RigidBodyDesc): RAPIER_NS.RigidBody;
}

/**
 * A recorded streamer's builders are handed a TileRecorder instead: what
 * they make is written down as plain data and made real when the tile is
 * done (see tilerecord.ts). The others get a TileKit, which puts each thing
 * into the scene as it is made.
 */
export type LayerBuilder<K = TileKit> = (i: number, j: number, kit: K) => Generator<void, void, void>;

interface TileLayer {
  objects: THREE.Object3D[];
  geometries: THREE.BufferGeometry[];
  bodies: RAPIER_NS.RigidBody[];
  job: Generator<void, void, void> | null;
  /** Build slices run so far. */
  steps: number;
  hidden?: boolean;
  coverable: THREE.Object3D[];
  /** Built by the worker: its record once it has come (null once made real). */
  ops?: Op[] | null;
  /** Waiting on the worker: nothing to do here until its record comes. */
  waiting?: boolean;
}

export type Layer = 'near' | 'far' | 'horizon';
type LayerName = Layer;
const LAYERS: LayerName[] = ['near', 'far', 'horizon'];

export class TileStreamer<K extends TileKit | TileRecorder = TileKit> {
  private loaded = new Map<string, TileLayer>(); // key: "near:i,j" / "far:i,j"
  private queue: { key: string; layer: LayerName; i: number; j: number; d: number }[] = [];
  /**
   * Built tile counts, and the longest single build slice (with which tile
   * and slice it was), for the debug overlay and tests. replayMs: the
   * longest a finished tile's record took to be made real (one slice of
   * its own), so the checks can show what handing tiles over costs.
   */
  stats = { near: 0, far: 0, horizon: 0, pending: 0, maxStepMs: 0, slowest: '', replayMs: 0, remote: false, frame: { ms: 0, what: '' } };
  /** Tiles asked of the worker and not yet come back: id -> the layer waiting for it. */
  private asked = new Map<number, { key: string; layer: TileLayer }>();
  private ids = 0;
  private idOf = new WeakMap<TileLayer, number>();

  constructor(
    private scene: THREE.Scene,
    private world: RAPIER_NS.World,
    private RAPIER: typeof RAPIER_NS,
    private builders: Record<LayerName, LayerBuilder<K>>,
    private bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    private radius: Record<LayerName, number> = { near: 620, far: 900, horizon: 1750 },
    /**
     * For builders handed a TileRecorder: the materials and geometries tiles
     * share, by name, and who hears of each tagged mesh as a tile's record
     * is made real.
     */
    private record?: {
      shared: Shared;
      onTag?: (o: THREE.Mesh, tag: TileTag) => void;
      /** Built in the background worker, not here (see Remote). */
      remote?: Remote;
      /**
       * Work done here for a tile the worker builds, while it does: what
       * the game itself reads of the place (a near tile's islands, for the
       * height of the ground under the car). A slice at a time.
       */
      warm?: (layer: Layer, i: number, j: number) => Generator<void, void, void> | null;
    },
  ) {
    this.stats.remote = !!record?.remote;
  }

  private get remote() {
    return this.record?.remote;
  }

  private tilesAround(x: number, z: number, r: number) {
    const out: { i: number; j: number; d: number }[] = [];
    const b = this.bounds;
    const i0 = Math.floor((Math.max(b.minX, x - r)) / TILE);
    const i1 = Math.floor((Math.min(b.maxX - 1e-3, x + r)) / TILE);
    const j0 = Math.floor((Math.max(b.minZ, z - r)) / TILE);
    const j1 = Math.floor((Math.min(b.maxZ - 1e-3, z + r)) / TILE);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        // Distance from the point to the tile rectangle.
        const dx = Math.max(i * TILE - x, 0, x - (i + 1) * TILE);
        const dz = Math.max(j * TILE - z, 0, z - (j + 1) * TILE);
        const d = Math.hypot(dx, dz);
        if (d <= r) out.push({ i, j, d });
      }
    }
    return out;
  }

  private kit(layer: TileLayer): TileKit {
    return {
      add: (o, coverable) => {
        layer.objects.push(o);
        if (coverable) {
          layer.coverable.push(o);
          if (layer.hidden) o.visible = false;
        }
        this.scene.add(o);
      },
      own: (g) => {
        layer.geometries.push(g);
        return g;
      },
      body: (desc) => {
        const b = this.world.createRigidBody(desc ?? this.RAPIER.RigidBodyDesc.fixed());
        layer.bodies.push(b);
        return b;
      },
    };
  }

  /** The tile's builder, then (recorded) its record made real, a slice of its own. */
  private *job(q: { layer: LayerName; i: number; j: number }, layer: TileLayer): Generator<void, void, void> {
    const r = this.record;
    if (!r) return yield* this.builders[q.layer](q.i, q.j, this.kit(layer) as K);
    const rec = new TileRecorder(r.shared);
    yield* this.builders[q.layer](q.i, q.j, rec as K);
    yield;
    // (?clonerec: the record copied the way a message from a worker would
    // be, to show it holds nothing but plain data.)
    const s0 = performance.now();
    const ops = CLONE_RECORDS ? structuredClone(rec.ops) : rec.ops;
    replay(ops, r.shared, this.scene, this.world, this.RAPIER, !!layer.hidden, r.onTag, layer);
    this.stats.replayMs = Math.max(this.stats.replayMs, performance.now() - s0);
  }

  /**
   * A tile the worker builds: what the game reads of it worked out here
   * meanwhile, then (once its record has come) the record made real a few
   * milliseconds at a time.
   */
  private *remoteJob(q: { layer: LayerName; i: number; j: number }, layer: TileLayer): Generator<void, void, void> {
    const r = this.record!;
    while (layer.ops === undefined) {
      layer.waiting = true;
      yield;
    }
    layer.waiting = false;
    // (After the record: it brings the tile's islands, worked out in the
    // worker, and this finds only any still missing.)
    const w = r.warm?.(q.layer, q.i, q.j);
    if (w) yield* w;
    const ops = layer.ops!;
    layer.ops = null;
    yield* replaySteps(ops, r.shared, this.scene, this.world, this.RAPIER, () => !!layer.hidden, r.onTag, layer, REPLAY_SLICE_MS);
  }

  /** A tile layer's record from the worker. (One no longer wanted, or asked again since, is let go.) */
  receive(id: number, ops: Op[]) {
    const a = this.asked.get(id);
    if (!a) return;
    this.asked.delete(id);
    if (this.loaded.get(a.key) !== a.layer) return;
    a.layer.ops = ops;
    a.layer.waiting = false;
  }

  /**
   * Nothing to do here for now: every tile still wanted is waiting on the
   * worker. (A loop building tiles until the ground is in stops then, and
   * lets the worker's answers in.)
   */
  idle(): boolean {
    if (!this.remote) return false;
    for (const q of this.queue) {
      const l = this.loaded.get(q.key);
      if (l ? l.job && !l.waiting : this.asked.size < IN_FLIGHT) return false;
    }
    return true;
  }

  /**
   * The worker could not start or failed: build every tile here from now
   * on, as before (each tile still waiting on it begun again).
   */
  goLocal() {
    if (!this.remote) return;
    this.record!.remote = undefined;
    this.stats.remote = false;
    this.asked.clear();
    for (const [key, layer] of [...this.loaded]) if (layer.job) this.unload(key, layer);
    this.lastPlan = { x: Infinity, z: Infinity };
  }

  /** Time the game spent taking in a message from the worker, counted as a build slice is. */
  noteMain(ms: number, what: string) {
    if (ms > this.stats.maxStepMs) {
      this.stats.maxStepMs = ms;
      this.stats.slowest = what;
    }
  }

  /** Work out what should be loaded around (x, z); queue builds, drop far tiles. */
  private plan(x: number, z: number) {
    const want = new Set<string>();
    this.queue = [];
    for (const layer of LAYERS) {
      // Unload a little beyond the load radius so tiles at the edge don't flicker.
      for (const t of this.tilesAround(x, z, this.radius[layer] + 60)) want.add(`${layer}:${t.i},${t.j}`);
      for (const t of this.tilesAround(x, z, this.radius[layer])) {
        const key = `${layer}:${t.i},${t.j}`;
        const have = this.loaded.get(key);
        if (!have || have.job) this.queue.push({ key, layer, ...t });
      }
    }
    for (const [key, layer] of this.loaded) if (!want.has(key)) this.unload(key, layer);
    // Nearest first; far (the roads you see) before near (the solid ground)
    // at equal distance: the near layer's road collider is made from the
    // far layer's road surface, which it would otherwise have to work out
    // again. The horizon is cheap and fills gaps on the skyline, so it
    // jumps ahead.
    const rank = (q: { layer: LayerName; d: number }) => (q.layer === 'horizon' ? q.d * 0.35 : q.d) + (q.layer === 'near' ? 1 : 0);
    this.queue.sort((a, b) => rank(a) - rank(b));
    this.stats.pending = this.queue.length;
  }

  private unload(key: string, layer: TileLayer) {
    const id = this.idOf.get(layer);
    if (id !== undefined && this.asked.delete(id)) this.remote?.drop(id);
    for (const o of layer.objects) this.scene.remove(o);
    for (const g of layer.geometries) g.dispose();
    for (const b of layer.bodies) this.world.removeRigidBody(b);
    this.loaded.delete(key);
    const name = key.slice(0, key.indexOf(':')) as LayerName;
    this.stats[name]--;
    if (name === 'far') this.cover(key, false);
  }

  /** Whether a tile's layer is built (and not still building). */
  built(layer: LayerName, i: number, j: number): boolean {
    const l = this.loaded.get(`${layer}:${i},${j}`);
    return !!l && !l.job;
  }

  /** Show or hide the horizon tile under a finished (or removed) far tile. */
  private cover(farKey: string, covered: boolean) {
    const h = this.loaded.get('horizon' + farKey.slice(3));
    if (!h) return;
    h.hidden = covered;
    for (const o of h.coverable) o.visible = !covered;
  }

  private open(q: { key: string; layer: LayerName; i: number; j: number }) {
    const layer: TileLayer = { objects: [], geometries: [], bodies: [], job: null, steps: 0, coverable: [] };
    if (q.layer === 'horizon') {
      const f = this.loaded.get('far' + q.key.slice(7));
      layer.hidden = !!f && !f.job;
    }
    this.loaded.set(q.key, layer);
    this.stats[q.layer]++;
    return layer;
  }

  /** One slice of a layer's build, timed. */
  private step(q: { key: string; layer: LayerName }, layer: TileLayer, budgetMs: number) {
    // (What this slice is, for the timing graph's note on a long frame:
    // with the worker, a near tile's islands worked out here, or a finished
    // tile made real; without it, the tile built here.)
    const what = !this.remote ? 'building a tile here' : layer.ops === undefined ? 'islands near the car' : 'making a tile real';
    const s0 = performance.now();
    if (layer.job!.next().done) {
      layer.job = null;
      if (q.layer === 'far') this.cover(q.key, true);
    }
    layer.steps++;
    const ms = performance.now() - s0;
    if (ms > this.stats.frame.ms) this.stats.frame = { ms, what: `${what} (${q.layer} ${q.key})` };
    if (budgetMs !== Infinity && ms > this.stats.maxStepMs) {
      this.stats.maxStepMs = ms;
      this.stats.slowest = `${q.key}#${layer.steps}`;
    }
  }

  /**
   * With the worker: ask it for the next tiles wanted (a few at a time),
   * and make real those whose records have come, nearest first, for up to
   * `budgetMs`.
   */
  private workRemote(budgetMs: number) {
    const t0 = performance.now();
    const remote = this.remote!;
    for (const q of this.queue) {
      if (this.asked.size >= IN_FLIGHT) break;
      if (this.loaded.has(q.key)) continue;
      const layer = this.open(q);
      const id = ++this.ids;
      this.idOf.set(layer, id);
      this.asked.set(id, { key: q.key, layer });
      layer.job = this.remoteJob(q, layer);
      remote.ask(id, q.layer, q.i, q.j);
    }
    for (let k = 0; k < this.queue.length; ) {
      const q = this.queue[k];
      const layer = this.loaded.get(q.key);
      if (!layer) {
        k++;
        continue;
      }
      while (layer.job) {
        this.step(q, layer, budgetMs);
        if (layer.waiting) break;
        if (performance.now() - t0 > budgetMs) return false;
      }
      if (layer.job) k++;
      else this.queue.splice(k, 1);
    }
    this.stats.pending = this.queue.length;
    return !this.queue.length;
  }

  /** Advance builds for up to `budgetMs`. Returns true when nothing is pending. */
  private work(budgetMs: number) {
    if (this.remote) return this.workRemote(budgetMs);
    const t0 = performance.now();
    while (this.queue.length) {
      const q = this.queue[0];
      let layer = this.loaded.get(q.key);
      if (!layer) {
        layer = this.open(q);
        layer.job = this.job(q, layer);
      }
      while (layer.job) {
        this.step(q, layer, budgetMs);
        if (performance.now() - t0 > budgetMs) return false;
      }
      this.queue.shift();
      this.stats.pending = this.queue.length;
    }
    return true;
  }

  private lastPlan = { x: Infinity, z: Infinity };
  /** Call every frame with the camera (or car) position. */
  update(x: number, z: number, budgetMs = 3) {
    this.stats.frame = { ms: 0, what: '' };
    if (Math.hypot(x - this.lastPlan.x, z - this.lastPlan.z) > 25) {
      this.lastPlan = { x, z };
      this.plan(x, z);
    }
    if (this.queue.length) this.work(budgetMs);
  }

  /**
   * Load what's needed to start at (x, z) right now: every near tile, and far
   * tiles out to `farNow` metres. The rest streams in over the first seconds.
   */
  prepare(x: number, z: number, farNow = 600) {
    this.lastPlan = { x, z };
    this.plan(x, z);
    // (With the worker, nothing is built here: the tiles are asked for as
    // the frames run, and the car is held until its ground has come.)
    if (this.remote) return;
    // The far edge of the skyline can stream in over the first seconds too.
    // (Never a far tile whose near tile is wanted now: see plan().)
    const farNeed = Math.max(farNow, this.radius.near);
    const defer = (q: { layer: LayerName; d: number }) => (q.layer === 'far' && q.d > farNeed) || (q.layer === 'horizon' && q.d > farNow * 1.6);
    const later = this.queue.filter(defer);
    this.queue = this.queue.filter((q) => !defer(q));
    this.work(Infinity);
    this.queue = later;
    this.stats.pending = later.length;
  }

  /**
   * Is the solid ground under (x, z) built yet? Off the map, where no tile
   * is ever built, there is nothing to wait for: yes. (Asked "no" there, a
   * car held after flying until its ground was built waited for good past
   * a road's end on the nose bench, 3741.4,2878.9.)
   */
  solidAt(x: number, z: number) {
    const b = this.bounds;
    if (x < b.minX || x >= b.maxX || z < b.minZ || z >= b.maxZ) return true;
    const l = this.loaded.get(`near:${Math.floor(x / TILE)},${Math.floor(z / TILE)}`);
    return !!l && !l.job;
  }
}
