// The map's background worker (plan "Build the map in the background",
// step 2). It builds the course for itself, for its tile builders only, and
// builds each tile layer the game asks for, one per turn of its own event
// loop, so a newer ask or a "no longer wanted" is heard between tiles. Each
// tile goes back as its record: plain data (tilerecord.ts), made real in the
// game a few milliseconds at a time. The game's frames never wait on a
// tile's build, nor on the browser's clear-ups of what a build throws away.
//
// Messages in:  { t: 'init', opts, search }   build the course (map as an absolute URL)
//               { t: 'ask', id, layer, i, j, first? }  build a tile layer (first: as if no tile were built before it, for the checks)
//               { t: 'drop', id }              a tile asked for is no longer wanted
// Messages out: { t: 'ready', ms }             course built, asks answered from now on
//               { t: 'tile', id, ops }         a tile layer's record
//               { t: 'failed', why }           the course could not be built: the game builds its tiles itself
//               { t: 'error', why }            a tile could not be built: likewise
import * as THREE from 'three';
import { buildPasirRisCourse, type CourseOpts, type TileBuilders } from '../courses/osmcity';
import { TileRecorder } from './tilerecord';
import type { Layer } from './stream';

type Ask = { id: number; layer: Layer; i: number; j: number; first?: boolean };

/**
 * The physics world and engine, as the course sees them here: there is
 * none, and nothing the course asks of them does anything. (A tile's solid
 * shapes are written into its record; those are made in the game.)
 */
const inert: any = new Proxy(function () {}, {
  get: (_t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => 0 : inert),
  apply: () => inert,
  construct: () => inert,
});

let tiles: TileBuilders | null = null;
const queue: Ask[] = [];
let busy = false;

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

const pump = () => {
  if (busy || !tiles || !queue.length) return;
  busy = true;
  setTimeout(() => {
    busy = false;
    const a = queue.shift();
    if (a && tiles) {
      try {
        const rec = new TileRecorder(tiles.shared);
        const t = tiles;
        const build = () => {
          for (const it = t.builders[a.layer](a.i, a.j, rec); !it.next().done; );
        };
        if (a.first) t.asFirst(build);
        else build();
        // (With the tile's islands, so the page need not work them out again.)
        post({ t: 'tile', id: a.id, ops: rec.ops, isl: t.islandsOf(a.i, a.j) });
      } catch (err) {
        post({ t: 'error', why: `${a.layer}:${a.i},${a.j}: ${(err as Error)?.stack ?? err}` });
        tiles = null;
        return;
      }
    }
    pump();
  });
};

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.t === 'init') {
    (globalThis as { __pageSearch?: string }).__pageSearch = m.search;
    const t0 = performance.now();
    try {
      const course = (await buildPasirRisCourse(new THREE.Scene(), inert, inert, { ...(m.opts as CourseOpts), role: 'worker' })) as unknown as { tileBuilders?: TileBuilders };
      if (!course.tileBuilders) throw new Error('the course has no tile builders');
      tiles = course.tileBuilders;
      post({ t: 'ready', ms: performance.now() - t0 });
      pump();
    } catch (err) {
      post({ t: 'failed', why: String((err as Error)?.stack ?? err) });
    }
  } else if (m.t === 'ask') {
    // (A check's ask, negative id, goes ahead of the game's.)
    if (m.id < 0) queue.unshift(m);
    else queue.push(m);
    pump();
  } else if (m.t === 'drop') {
    const k = queue.findIndex((q) => q.id === m.id);
    if (k >= 0) queue.splice(k, 1);
  }
};
