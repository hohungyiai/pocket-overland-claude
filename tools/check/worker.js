// In-page check (run with ?debug): the tiles the map's background worker
// builds (plan "Build the map in the background", step 2) are the same as
// the game's own build of them, bit for bit. Each sampled tile is built in
// all three layers both ways and the two records' fingerprints compared
// (every number, name and byte, in order); where they differ, the records
// are gone through to say where and by how much.
//
// (Each built as if it were the first tile built, both ways: on the
// redrawn roads an island's lawn meets the next tile's along their border
// at heights worked out once, by whichever of the two tiles is built
// first (islandSheet, borderKept), and those differ by up to a centimetre
// with which one it was. So, built after other tiles, a tile could come
// out a little different in the worker than here, as it can on main from
// one drive to the next. Found by this check, 7 Dec; built as the first,
// every tile on the trial map is the same both ways.)
// window.__workerTilesAll = true samples every tile.
const cmpRecords = (W, H) => {
  let max = 0;
  const num = (a, b) => {
    if (a === b || (a !== a && b !== b)) return true;
    if (typeof a !== 'number' || typeof b !== 'number') return false;
    max = Math.max(max, Math.abs(a - b));
    return true;
  };
  const arr = (a, b, exact = false) => {
    if (!a || !b) return a === b;
    if (a.constructor !== b.constructor || a.length !== b.length) return false;
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k] && (exact || !num(a[k], b[k]))) return false;
    return true;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (W.length !== H.length) return { why: `${W.length} vs ${H.length} steps` };
  for (let k = 0; k < W.length; k++) {
    const a = W[k], b = H[k];
    if (a.op !== b.op) return { why: `step ${k}: ${a.op} vs ${b.op}` };
    if (a.op === 'body') continue;
    if (a.op === 'col') {
      const p = a.desc, q = b.desc;
      if (a.body !== b.body || p.shape.s !== q.shape.s) return { why: `step ${k}: collider` };
      for (const f of ['hx', 'hy', 'hz', 'hh', 'r', 'nrows', 'ncols']) if (!num(p.shape[f], q.shape[f])) return { why: `step ${k}: collider ${f}` };
      if (!arr(p.shape.heights, q.shape.heights) || !arr(p.shape.pos, q.shape.pos) || !arr(p.shape.idx, q.shape.idx, true)) return { why: `step ${k}: collider shape` };
      if (!arr(p.t, q.t) || !arr(p.r, q.r) || !num(p.f, q.f) || !same(p.shape.scale, q.shape.scale)) return { why: `step ${k}: collider place` };
      continue;
    }
    const p = a.obj, q = b.obj;
    for (const f of ['kind', 'mat', 'cast', 'recv', 'coverable', 'count']) if (p[f] !== q[f]) return { why: `step ${k}: mesh ${f}` };
    if (!same(p.tag, q.tag)) return { why: `step ${k}: mesh tag` };
    if (!arr(p.pos, q.pos) || !arr(p.quat, q.quat) || !arr(p.scale, q.scale) || !arr(p.matrices, q.matrices) || !arr(p.colors, q.colors) || !arr(p.sphere, q.sphere)) return { why: `step ${k}: mesh place or instances` };
    if (typeof p.geo === 'string' || typeof q.geo === 'string') {
      if (p.geo !== q.geo) return { why: `step ${k}: shared geometry` };
      continue;
    }
    if (p.geo.attrs.length !== q.geo.attrs.length || !same(p.geo.groups, q.geo.groups) || !arr(p.geo.index, q.geo.index, true)) return { why: `step ${k}: mesh ${p.mat} triangles` };
    for (let t = 0; t < p.geo.attrs.length; t++) {
      const u = p.geo.attrs[t], v = q.geo.attrs[t];
      if (u.name !== v.name || u.itemSize !== v.itemSize || u.normalized !== v.normalized || !arr(u.array, v.array)) return { why: `step ${k}: mesh ${p.mat} ${u.name}` };
    }
  }
  return { max };
};
window.__checkWorkerTiles = async (all = false) => {
  const d = globalThis.__osm;
  if (!d.hasWorker) return { samples: 0, bad: 0, worst: [], unit: 'tile layers', note: 'built without the worker (?mainbuild)' };
  const keys = d.farTiles().sort();
  const want = window.__workerTilesAll ? keys.length : 48;
  const step = Math.max(1, Math.floor(keys.length / want));
  const bad = [];
  let n = 0, exact = 0;
  for (let q = 0; q < keys.length; q += step) {
    const [i, j] = keys[q].split(',').map(Number);
    for (const layer of ['far', 'near', 'horizon']) {
      const { worker, here, isl } = await d.tileRecords(layer, i, j, true);
      n++;
      // (The islands the worker sends with the tile, taken by the page as
      // they are, must be the ones the page would work out itself.)
      if (isl && isl.worker !== isl.here) bad.push({ tile: `${layer}:${i},${j}`, x: (i + 0.5) * 200, z: (j + 0.5) * 200, why: `its islands (${isl.cells} cells) differ from the page's own`, over: 1 });
      if (d.hashOps(worker) === d.hashOps(here)) {
        exact++;
        continue;
      }
      const c = cmpRecords(worker, here);
      bad.push({ tile: `${layer}:${i},${j}`, x: (i + 0.5) * 200, z: (j + 0.5) * 200, why: c.why ?? (c.max > 0 ? `off by ${c.max}` : 'the same numbers, but not the same record (a name, a type, a setting)'), over: c.why || !(c.max > 0) ? 1 : c.max });
    }
  }
  return { samples: n, bad: bad.length, worst: all ? bad : bad.slice(0, 40), unit: 'tile layers', note: `${n} tile layers built both ways (${keys.length} tiles in all), ${exact} bit for bit the same` };
};
