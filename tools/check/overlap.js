// No two surfaces in the same place (the user's flicker, 3 Dec 2026).
//
// The user pinned a dark patch on the Tampines Viaduct's wall at
// 1367.2,601.1 that "flickers in and out as I approach it". Two upright
// faces lay 6 mm apart there: the wall drawn by the tile the viaduct belongs
// to (6,2), and a second copy drawn by the next tile (6,3), which could not
// see the first. The screen's depth test cannot tell two faces that close
// apart, so it shows one, then the other, as the camera moves.
//
// __checkOverlap: anywhere on the map, two drawn surfaces of any kind (road,
//   kerb, wall, deck, lawn, footpath, line, building)
//   of two different kinds (a white line and a yellow one count as two) lie
//   parallel within 1 cm of each other over more than 50 cm2. That is the
//   flicker. A material's pull towards the eye (polygonOffset, MAT in
//   src/courses/osmcity.ts) settles it only where the two lie in one plane
//   (within 1 mm), or where the one with the stronger pull lies over the
//   other, seen from above: the viaduct's kerb side (pull -2) and its wall
//   (0), upright, fought all the same, 7.7 mm apart.
//   Faces turned away from each other count too where both are drawn from
//   both sides (all but the lawn and the road's side faces).
// __checkOverlapSelf: the same, for two pieces of one kind (in one tile or
//   two): a piece of path, road, line or deck laid twice over itself. Both
//   copies look alike, so it seldom shows, but either can be the one seen.
//
// It asks only what is drawn: every tile's own buffers (tileAccs) and the
// pieces a neighbouring tile laid over the same spot.

window.__overlapHits = () => {
  if (window.__ovHits) return window.__ovHits;
  const d = globalThis.__osm;
  // (Drawn from one side only: groundMat and MAT.roadSide in
  // src/courses/osmcity.ts; all the others from both.)
  const ONE_SIDE = new Set(['lawn', 'roadSide']);
  // (Each buffer's pull towards the eye, polygonOffset: MAT in
  // src/courses/osmcity.ts; the lawn, the walls and the roofs have none.)
  const PULL = { road: -3, kerb: -2, kerbSide: -2, roadSide: 0, kerbFoot: 0, white: -5, yellow: -5, box: -5, foot: -1, cycle: -2, rail: -1, ballast: -1, deck: 0, lawnWall: 0 };
  const pull = (k) => PULL[k] ?? 0;
  const GAP = 0.01;
  const AREA = 0.005;
  const kinds = [];
  const kindId = (k) => {
    let i = kinds.indexOf(k);
    if (i < 0) kinds.push(k), (i = kinds.length - 1);
    return i;
  };
  // Every tile's triangles: corners, the buffer's kind, and the box they fill.
  let samples = 0;
  const load = (k) => {
    const accs = d.tileAccs(k);
    let n = 0;
    for (const r of Object.values(accs)) if (r && r.idx) n += r.idx.length / 3;
    const P = new Float32Array(n * 9);
    const K = new Uint8Array(n);
    const B = new Float32Array(n * 6);
    let t = 0;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const [kind, r] of Object.entries(accs)) {
      if (!r || !r.idx) continue;
      const id = kindId(kind);
      const { pos, idx } = r;
      for (let q = 0; q < idx.length; q += 3) {
        const o = t * 9;
        for (let c = 0; c < 3; c++) {
          const v = idx[q + c] * 3;
          P[o + c * 3] = pos[v];
          P[o + c * 3 + 1] = pos[v + 1];
          P[o + c * 3 + 2] = pos[v + 2];
        }
        // (No area: nothing drawn.)
        const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2];
        const vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        if (Math.hypot(cx, cy, cz) < 2e-4) continue;
        K[t] = id;
        for (let a = 0; a < 3; a++) {
          B[t * 6 + a] = Math.min(P[o + a], P[o + 3 + a], P[o + 6 + a]);
          B[t * 6 + 3 + a] = Math.max(P[o + a], P[o + 3 + a], P[o + 6 + a]);
          box[a] = Math.min(box[a], B[t * 6 + a]);
          box[3 + a] = Math.max(box[3 + a], B[t * 6 + 3 + a]);
        }
        t++;
      }
    }
    samples += t;
    return { k, n: t, P, K, B, box };
  };

  // Two triangles: the patch where one lies over the other, seen square on
  // to the first, and how far apart they are across it.
  const plane = (P, o) => {
    const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2];
    const vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    (nx /= l), (ny /= l), (nz /= l);
    return [nx, ny, nz, nx * P[o] + ny * P[o + 1] + nz * P[o + 2]];
  };
  const clip = (poly, a, b) => {
    // (Keep the side of a->b the triangle lies on: left, as it is wound.)
    const out = [];
    const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    return out;
  };
  const hits = [];
  const pair = (A, i, Bt, j) => {
    const ka = kinds[A.K[i]], kb = kinds[Bt.K[j]];
    const pa = plane(A.P, i * 9), pb = plane(Bt.P, j * 9);
    const dot = pa[0] * pb[0] + pa[1] * pb[1] + pa[2] * pb[2];
    if (Math.abs(dot) < 0.996) return;
    if (dot < 0 && (ONE_SIDE.has(ka) || ONE_SIDE.has(kb))) return;
    // (Seen along the first's strongest axis.)
    const ax = [Math.abs(pa[0]), Math.abs(pa[1]), Math.abs(pa[2])];
    const w = ax[0] > ax[1] ? (ax[0] > ax[2] ? 0 : 2) : ax[1] > ax[2] ? 1 : 2;
    const u = (w + 1) % 3, v = (w + 2) % 3;
    const flat = (P, o) => [0, 1, 2].map((c) => [P[o + c * 3 + u], P[o + c * 3 + v]]);
    let ta = flat(A.P, i * 9);
    const area2 = (p) => {
      let s = 0;
      for (let q = 0; q < p.length; q++) s += p[q][0] * p[(q + 1) % p.length][1] - p[(q + 1) % p.length][0] * p[q][1];
      return s / 2;
    };
    if (area2(ta) < 0) ta = [ta[0], ta[2], ta[1]];
    let poly = flat(Bt.P, j * 9);
    for (let e = 0; e < 3 && poly.length; e++) poly = clip(poly, ta[e], ta[(e + 1) % 3]);
    if (poly.length < 3) return;
    const area = Math.abs(area2(poly)) / ax[w];
    if (area < AREA) return;
    // (How far apart, square to the first, at each corner of the patch.)
    const along = (p, [x, y]) => (p[3] - p[u] * x - p[v] * y) / p[w];
    let gap = 0, cx = 0, cy = 0, cz = 0;
    for (const q of poly) {
      gap += Math.abs(along(pa, q) - along(pb, q)) * ax[w];
      const c = [0, 0, 0];
      (c[u] = q[0]), (c[v] = q[1]), (c[w] = along(pa, q));
      (cx += c[0]), (cy += c[1]), (cz += c[2]);
    }
    gap /= poly.length;
    if (gap > GAP) return;
    // (Two pulls: the stronger is drawn over the weaker where they lie in
    // one plane, or where it lies over it, seen from above. A wall, seen
    // from either side, has no over: there the pull holds only in one plane.)
    if (pull(ka) !== pull(kb)) {
      let lift = 0, most = 0;
      for (const q of poly) {
        const g = along(pa, q) - along(pb, q);
        (lift += g), (most = Math.max(most, Math.abs(g) * ax[w]));
      }
      if (most < 0.001) return;
      if (w === 1) {
        // (Height of the stronger over the weaker.)
        const over = ((pull(ka) < pull(kb) ? 1 : -1) * lift) / poly.length;
        if (over > -0.001) return;
      }
    }
    const m = poly.length;
    hits.push({ x: +(cx / m).toFixed(1), y: +(cy / m).toFixed(2), z: +(cz / m).toFixed(1), value: +area.toFixed(3), gap: +gap.toFixed(4), kinds: `${ka}/${kb}`, twin: ka === kb, tiles: A === Bt ? A.k : `${A.k}|${Bt.k}` });
  };
  // Within a tile, and between tiles whose pieces reach over each other.
  const C = 2;
  // (A tile at a time, west to east, each against those it can reach: the
  // whole map's at once is more than the page can hold. 200 m: TILE in
  // src/world/stream.ts.)
  const TILE = 200;
  const order = d.farTiles().map((k) => [k, ...k.split(',').map(Number)]).sort((p, q) => p[1] - q[1] || p[2] - q[2]);
  let kept = [];
  for (const [k, ti] of order) {
    const A = load(k);
    kept = kept.filter((Bt) => Bt.box[3] >= ti * TILE - 50);
    const grid = new Map();
    for (let i = 0; i < A.n; i++) {
      const b = i * 6;
      for (let gx = Math.floor(A.B[b] / C); gx <= Math.floor(A.B[b + 3] / C); gx++)
        for (let gz = Math.floor(A.B[b + 2] / C); gz <= Math.floor(A.B[b + 5] / C); gz++) {
          const key = gx * 100003 + gz;
          (grid.get(key) ?? grid.set(key, []).get(key)).push(i);
        }
    }
    const meet = (Bt, j, self) => {
      const b = j * 6, X = Bt.B;
      const seen = new Set();
      for (let gx = Math.floor(X[b] / C); gx <= Math.floor(X[b + 3] / C); gx++)
        for (let gz = Math.floor(X[b + 2] / C); gz <= Math.floor(X[b + 5] / C); gz++)
          for (const i of grid.get(gx * 100003 + gz) ?? []) {
            if ((self && i <= j) || seen.has(i)) continue;
            seen.add(i);
            const c = i * 6, Y = A.B;
            if (Y[c] > X[b + 3] + GAP || Y[c + 3] < X[b] - GAP || Y[c + 1] > X[b + 4] + GAP || Y[c + 4] < X[b + 1] - GAP || Y[c + 2] > X[b + 5] + GAP || Y[c + 5] < X[b + 2] - GAP) continue;
            pair(A, i, Bt, j);
          }
    };
    for (let j = 0; j < A.n; j++) meet(A, j, true);
    for (const Bt of kept) {
      const p = A.box, q = Bt.box;
      if (p[0] > q[3] || p[3] < q[0] || p[2] > q[5] || p[5] < q[2]) continue;
      for (let j = 0; j < Bt.n; j++) {
        const b = j * 6;
        if (Bt.B[b] > p[3] || Bt.B[b + 3] < p[0] || Bt.B[b + 2] > p[5] || Bt.B[b + 5] < p[2]) continue;
        meet(Bt, j, false);
      }
    }
    kept.push(A);
  }
  return (window.__ovHits = { samples, hits });
};

// Patches that touch, gathered into places, the largest first.
const overlapPlaces = (hits) => {
  const cells = new Map();
  for (const h of hits) {
    const key = `${Math.floor(h.x / 2)},${Math.floor(h.z / 2)}`;
    (cells.get(key) ?? cells.set(key, []).get(key)).push(h);
  }
  const seen = new Set();
  const bad = [];
  for (const key of cells.keys()) {
    if (seen.has(key)) continue;
    seen.add(key);
    const group = [];
    const todo = [key];
    while (todo.length) {
      const c = todo.pop();
      group.push(...cells.get(c));
      const [ci, cj] = c.split(',').map(Number);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const n = `${ci + di},${cj + dj}`;
          if (cells.has(n) && !seen.has(n)) seen.add(n), todo.push(n);
        }
    }
    group.sort((p, q) => q.value - p.value);
    const total = group.reduce((s, h) => s + h.value, 0);
    bad.push({ ...group[0], value: +total.toFixed(3), points: group.length, kinds: [...new Set(group.map((h) => h.kinds))].join(' ') });
  }
  return bad.sort((p, q) => q.value - p.value);
};
window.__checkOverlap = (all = false) => {
  const { samples, hits } = window.__overlapHits();
  const bad = overlapPlaces(hits.filter((h) => !h.twin));
  return { samples, bad: bad.length, worst: all ? bad : bad.slice(0, 40), unit: 'm2' };
};
window.__checkOverlapSelf = (all = false) => {
  const { samples, hits } = window.__overlapHits();
  const bad = overlapPlaces(hits.filter((h) => h.twin));
  return { samples, bad: bad.length, worst: all ? bad : bad.slice(0, 40), unit: 'm2' };
};
