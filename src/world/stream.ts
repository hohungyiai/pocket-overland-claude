import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { TileRecorder, replay, type Shared, type TileTag } from './tilerecord';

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

const CLONE_RECORDS = /[?&]clonerec\b/.test(globalThis.location?.search ?? '');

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
  stats = { near: 0, far: 0, horizon: 0, pending: 0, maxStepMs: 0, slowest: '', replayMs: 0 };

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
    private record?: { shared: Shared; onTag?: (o: THREE.Mesh, tag: TileTag) => void },
  ) {}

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

  /** Advance builds for up to `budgetMs`. Returns true when nothing is pending. */
  private work(budgetMs: number) {
    const t0 = performance.now();
    while (this.queue.length) {
      const q = this.queue[0];
      let layer = this.loaded.get(q.key);
      if (!layer) {
        layer = { objects: [], geometries: [], bodies: [], job: null, steps: 0, coverable: [] };
        if (q.layer === 'horizon') {
          const f = this.loaded.get('far' + q.key.slice(7));
          layer.hidden = !!f && !f.job;
        }
        layer.job = this.job(q, layer);
        this.loaded.set(q.key, layer);
        this.stats[q.layer]++;
      }
      while (layer.job) {
        const s0 = performance.now();
        if (layer.job.next().done) {
          layer.job = null;
          if (q.layer === 'far') this.cover(q.key, true);
        }
        layer.steps++;
        const ms = performance.now() - s0;
        if (budgetMs !== Infinity && ms > this.stats.maxStepMs) {
          this.stats.maxStepMs = ms;
          this.stats.slowest = `${q.key}#${layer.steps}`;
        }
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
