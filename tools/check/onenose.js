// The TPE's nose by the slip road (N1, the user's six pins of 3 Dec), read
// off what is built, slice by slice across the island: for the one-piece
// nose (osmcity.ts, noseOver), and to show what main builds there.
// The island's line: from 1305,544 along (0.733, 0.680) for 80 m, across
// it every 0.25 m, 2.5 m either side, every 2.5 cm.
//
// __checkONCrease: across a kerb's top, no step over 2 cm between points
//   2.5 cm apart, unless a wall stands between them (rule N: one kerb top,
//   no crease; the user's pin 2, "disjointed nose").
// __checkONLawn: no grass on the island narrower than 0.5 m (the user's
//   pins 4 and 5, grass showing through the wall), and none more than 2 cm
//   under the kerb beside it. Not within a grass patch's rounded start: the
//   round end the user asked for (5 Dec) is narrower than 0.5 m at its
//   first slices, up to its radius along (half the patch's width, at most
//   0.5 m). The user's tap, 6 Dec.
// __checkONFaces: every wall and face on the island grows from nothing: its
//   height over the island's top never jumps more than 5 cm from one slice
//   to the next (pin 3, "fin ends abruptly").
// __checkONTilt: no kerb top on the island tilts more than 1 in 20 across
//   it, nor along it steeper than the roads beside it by over 1 in 50 (the
//   user's tap 6 Dec: counted as one slope, paving on a hill failed as the
//   old islands' kerbs do, 821 of them on main).
// __checkONLine: the yellow line runs all round the island, 0.2 to 0.5 m
//   out from its kerb on each side and round its point, on the road (0 to 3
//   cm over it), never broken (pin 1, "broken yellow lines").
// __checkONAlong: along the island, no surface steps or kinks: at every
//   point of a slice, its height within 1 cm of the mean of the slices
//   0.25 m either side where all three are the same surface (the seams
//   where the nose meets the old pieces, and any crease along).
// __checkONHoles: between the roads' outer paving on each slice, no hole:
//   every point has road, kerb, grass or a painted line over it (the paving
//   ahead of the point, cut round the nose). (A line counts: a 2.5 cm crack
//   in the TPE's paving under its yellow line at 1357.02,590.86 is on main
//   too, and covered.)
// The checks judge the slices up to 77 m along, 1.5 m past where the nose
// meets the verge's old pieces (75.4 m): the verge beyond is the full-map
// checks'.

// The slices of one nose's frame: a centre line (straight for N1; for
// every other one-piece nose, through its rows' middles, so the slices
// stay square across a curving island), HALF either side, judged to
// judgeTo along. The accs of each tile read once (onTileAccs).
const onTiles = new Map();
const onTileAccs = (k) => onTiles.get(k) ?? onTiles.set(k, globalThis.__osm.tileAccs(k)).get(k);
window.__onSlicesFor = (F) => {
  const d = globalThis.__osm;
  const DS = 0.25, DT = 0.025, HALF = F.half;
  // The centre line, by length along it: position and direction at a.
  const L = F.line, cum = [0];
  for (let i = 1; i < L.length; i++) cum.push(cum[i - 1] + Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]));
  const LEN = cum[cum.length - 1];
  const frameAt = (a) => {
    let i = 1;
    while (i < L.length - 1 && cum[i] < a) i++;
    const l = cum[i] - cum[i - 1] || 1, t = (a - cum[i - 1]) / l;
    const ax = (L[i][0] - L[i - 1][0]) / l, az = (L[i][1] - L[i - 1][1]) / l;
    return { O: [L[i - 1][0] + (L[i][0] - L[i - 1][0]) * t, L[i - 1][1] + (L[i][1] - L[i - 1][1]) * t], ax, az, cx: -az, cz: ax };
  };
  /** Along and across of (x, z) against the centre line (its nearest piece). */
  const place = (x, z) => {
    let best = { al: NaN, ac: Infinity, dd: Infinity };
    for (let i = 1; i < L.length; i++) {
      const l = cum[i] - cum[i - 1] || 1, ax = (L[i][0] - L[i - 1][0]) / l, az = (L[i][1] - L[i - 1][1]) / l;
      const u = (x - L[i - 1][0]) * ax + (z - L[i - 1][1]) * az, v = (x - L[i - 1][0]) * -az + (z - L[i - 1][1]) * ax;
      const dd = Math.hypot(u - Math.max(0, Math.min(l, u)), v);
      if (dd < best.dd) best = { al: cum[i - 1] + u, ac: v, dd };
    }
    return best;
  };
  const bx0 = Math.min(...L.map((p) => p[0])) - HALF - 3, bx1 = Math.max(...L.map((p) => p[0])) + HALF + 3, bz0 = Math.min(...L.map((p) => p[1])) - HALF - 3, bz1 = Math.max(...L.map((p) => p[1])) + HALF + 3;
  const keys = new Set();
  for (let a = 0; a <= LEN + 1e-9; a += 2) {
    const f = frameAt(a);
    for (const s of [-HALF, 0, HALF]) keys.add(`${Math.floor((f.O[0] + f.cx * s) / 200)},${Math.floor((f.O[1] + f.cz * s) / 200)}`);
  }
  const far = new Set(d.farTiles());
  const TOPS = ['road', 'kerb', 'lawn', 'yellow'], FACES = ['deck', 'lawnWall', 'kerbSide'];
  const tris = [], faces = [], kerbTris = [];
  const grid = new Map();
  for (const k of keys) {
    if (!far.has(k)) continue;
    const accs = onTileAccs(k);
    for (const [key, A] of Object.entries(accs)) {
      const top = TOPS.indexOf(key), face = FACES.includes(key);
      if (top < 0 && !face) continue;
      const P = A.pos, I = A.idx;
      for (let q = 0; q < I.length; q += 3) {
        const a = I[q] * 3, b = I[q + 1] * 3, c = I[q + 2] * 3;
        // (By all three corners: a road's strip runs in long pieces, whose middles lie far off.)
        if (Math.max(P[a], P[b], P[c]) < bx0 || Math.min(P[a], P[b], P[c]) > bx1 || Math.max(P[a + 2], P[b + 2], P[c + 2]) < bz0 || Math.min(P[a + 2], P[b + 2], P[c + 2]) > bz1) continue;
        const det = (P[b + 2] - P[c + 2]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 2] - P[c + 2]);
        if (face) {
          faces.push({ key, v: [[P[a], P[a + 1], P[a + 2]], [P[b], P[b + 1], P[b + 2]], [P[c], P[c + 1], P[c + 2]]] });
          continue;
        }
        if (Math.abs(det) < 1e-9) continue;
        const t = tris.length;
        tris.push([P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2], top, det]);
        if (key === 'kerb') kerbTris.push(t);
        for (let i = Math.floor(Math.min(P[a], P[b], P[c])); i <= Math.floor(Math.max(P[a], P[b], P[c])); i++)
          for (let j = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2])); j <= Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2])); j++) (grid.get(i * 100003 + j) ?? grid.set(i * 100003 + j, []).get(i * 100003 + j)).push(t);
      }
    }
  }
  /** Every top surface over (x, z): [kind index, height][]. */
  const hits = (x, z) => {
    const out = [];
    for (const t of grid.get(Math.floor(x) * 100003 + Math.floor(z)) ?? []) {
      const [ax_, ay, az_, bx, by, bz, cx_, cy, cz_, ki, det] = tris[t];
      const l1 = ((bz - cz_) * (x - cx_) + (cx_ - bx) * (z - cz_)) / det, l2 = ((cz_ - az_) * (x - cx_) + (ax_ - cx_) * (z - cz_)) / det, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      out.push([ki, l1 * ay + l2 * by + l3 * cy]);
    }
    return out;
  };
  const slices = [];
  for (let a = 0; a <= LEN + 1e-9; a += DS) {
    const { O, ax, az, cx, cz } = frameAt(a);
    const pts = [];
    for (let s = -HALF; s <= HALF + 1e-9; s += DT) {
      const x = O[0] + cx * s, z = O[1] + cz * s;
      const h = hits(x, z);
      // (The top surface, markings aside; and the yellow line's height, and the road's under it.)
      let kind = -1, y = -Infinity, yel = NaN, road = -Infinity;
      for (const [k, yy] of h) {
        if (k === 3) yel = Math.max(yel === yel ? yel : -Infinity, yy);
        else if (yy > y) (y = yy), (kind = k);
        if (k === 0 && yy > road) road = yy;
      }
      pts.push({ s, x, z, kind, y, yel, road });
    }
    // The faces cut by this slice: [s, bottom, top, key].
    const cut = [];
    const X0 = O[0], Z0 = O[1];
    for (const f of faces) {
      const sd = f.v.map((p) => (p[0] - X0) * ax + (p[2] - Z0) * az);
      if (Math.min(...sd) > 0 || Math.max(...sd) < 0) continue;
      const q = [];
      for (let e = 0; e < 3; e++) {
        const p = f.v[e], r = f.v[(e + 1) % 3], dp = sd[e], dr = sd[(e + 1) % 3];
        if ((dp <= 0) !== (dr <= 0) || dp === 0) {
          const u = dp === dr ? 0 : dp / (dp - dr);
          q.push([(p[0] + (r[0] - p[0]) * u - X0) * cx + (p[2] + (r[2] - p[2]) * u - Z0) * cz, p[1] + (r[1] - p[1]) * u]);
        }
      }
      if (q.length < 2) continue;
      const s0 = Math.min(...q.map((v) => v[0])), s1 = Math.max(...q.map((v) => v[0]));
      if (s1 - s0 > 0.03 || Math.abs(s0) > HALF) continue;
      cut.push([(s0 + s1) / 2, Math.min(...q.map((v) => v[1])), Math.max(...q.map((v) => v[1])), f.key]);
    }
    // The island: the run of kerb or grass with road either side.
    let i0 = -1, i1 = -1;
    for (let i = 0; i < pts.length; i++) if (pts[i].kind === 1 || pts[i].kind === 2) (i0 < 0 ? (i0 = i) : 0), (i1 = i);
    const isle = i0 >= 0 && pts.slice(0, i0).some((p) => p.kind === 0) && pts.slice(i1 + 1).some((p) => p.kind === 0) ? [i0, i1] : null;
    slices.push({ a, pts, cut, isle, X0, Z0 });
  }
  for (const sl of slices) sl.judged = sl.a <= F.judgeTo + 1e-9;
  return { slices, place, frameAt, half: HALF, judgeTo: F.judgeTo, DS, DT, tris, kerbTris, keys: [...keys] };
};
// N1's own frame, as these checks first read it.
window.__onSlices = () => (window.__onS ??= window.__onSlicesFor({ line: [[1305, 544], [1305 + 0.733 / Math.hypot(0.733, 0.68) * 80, 544 + 0.68 / Math.hypot(0.733, 0.68) * 80]], half: 2.5, judgeTo: 77 }));
const onOut = (bad, samples, unit = 'm') => {
  bad.sort((p, q) => q.over - p.over);
  return { samples, bad: bad.length, worst: bad, unit };
};
const onXZ = (p) => ({ x: +p.x.toFixed(2), z: +p.z.toFixed(2) });
const onWallBetween = (sl, s0, s1) => sl.cut.some((c) => c[0] >= Math.min(s0, s1) - 0.005 && c[0] <= Math.max(s0, s1) + 0.005 && c[3] !== 'kerbSide');

window.__checkONCrease = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices } = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  for (const sl of slices) {
    if (!sl.isle || !sl.judged) continue;
    for (let i = sl.isle[0]; i < sl.isle[1]; i++) {
      const p = sl.pts[i], q = sl.pts[i + 1];
      if (p.kind !== 1 || q.kind !== 1) continue;
      n++;
      const dy = Math.abs(q.y - p.y);
      if (dy > 0.02 && !onWallBetween(sl, p.s, q.s)) bad.push({ ...onXZ(p), over: +dy.toFixed(3), what: 'crease across a kerb top' });
    }
  }
  return onOut(bad, n);
};

window.__checkONLawn = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices, DT } = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  // (Each slice's grass across the island, and so where each patch begins.)
  const G = slices.map((sl) => {
    let g = 0;
    if (sl.isle) for (let i = sl.isle[0]; i <= sl.isle[1]; i++) if (sl.pts[i].kind === 2) g++;
    return g * DT;
  });
  /** Is slice k within the rounded start of its grass patch? */
  const inStart = (k) => {
    let k0 = k;
    while (k0 > 0 && G[k0 - 1] > 0) k0--;
    if (k0 === 0) return false;
    let w = 0;
    for (let j = k0; j < slices.length && slices[j].a - slices[k0].a <= 1.5 + 1e-9; j++) w = Math.max(w, G[j]);
    return slices[k].a - slices[k0].a <= Math.min(0.5, w / 2) + 1e-6;
  };
  for (let k = 0; k < slices.length; k++) {
    const sl = slices[k];
    if (!sl.isle || !sl.judged) continue;
    let run = 0;
    // (Asked of every point on the island: grass or not. Counted by grass
    // points alone, a nose with less grass read as a blind check.)
    n += sl.isle[1] - sl.isle[0] + 1;
    for (let i = sl.isle[0]; i <= sl.isle[1] + 1; i++) {
      const p = sl.pts[i];
      if (p && p.kind === 2) {
        run++;
        for (const q of [sl.pts[i - 1], sl.pts[i + 1]])
          if (q && q.kind === 1 && q.y - p.y > 0.02 && !onWallBetween(sl, p.s, q.s)) bad.push({ ...onXZ(p), over: +(q.y - p.y).toFixed(3), what: 'grass under its kerb' });
        continue;
      }
      if (run && run * DT < 0.5 - 1e-6 && !inStart(k)) bad.push({ ...onXZ(sl.pts[i - 1]), over: +(0.5 - run * DT).toFixed(3), what: `grass ${(run * DT).toFixed(2)} m across` });
      run = 0;
    }
  }
  return onOut(bad, n);
};

window.__checkONFaces = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices } = S0 ?? window.__onSlices();
  // Each slice's tallest face standing on the island: its top over the island's top beside it, lower side.
  const tall = slices.map((sl) => {
    if (!sl.isle) return { h: 0 };
    let best = { h: 0 };
    for (const c of sl.cut) {
      const i = sl.pts.findIndex((p) => p.s >= c[0]);
      if (i <= sl.isle[0] || i > sl.isle[1]) continue;
      const lo = Math.min(sl.pts[i - 1].y, sl.pts[i].y);
      // (Over a hole, the face's own foot.)
      const h = c[2] - (lo > -Infinity ? lo : c[1]);
      if (h > best.h) best = { h, p: sl.pts[i] };
    }
    return best;
  });
  const bad = [];
  for (let k = 0; k < slices.length; k++) {
    if (!slices[k].judged) continue;
    const prev = k ? tall[k - 1].h : 0, next = k + 1 < slices.length ? tall[k + 1].h : tall[k].h;
    const jump = Math.max(tall[k].h - prev, tall[k].h - next);
    if (tall[k].p && jump > 0.05) bad.push({ ...onXZ(tall[k].p), over: +jump.toFixed(3), what: `face ${tall[k].h.toFixed(2)} m tall, ${jump.toFixed(2)} m over the next slice's` });
  }
  return onOut(bad, slices.length);
};

window.__checkONTilt = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0, '1 in');
  const S = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  // (The roads' slope along each slice: each side's road at the island's
  // edge, against the slices either side.)
  const edgeY = (sl, side) => {
    if (!sl || !sl.isle) return NaN;
    const i = side ? sl.isle[1] + 2 : sl.isle[0] - 2;
    const p = sl.pts[i];
    return p && p.kind === 0 ? p.y : NaN;
  };
  const roadSlope = S.slices.map((sl, k) => {
    let m = NaN;
    for (const side of [0, 1])
      for (let j = Math.max(1, k - 2); j <= Math.min(S.slices.length - 2, k + 2); j++) {
        const g = Math.abs(edgeY(S.slices[j + 1], side) - edgeY(S.slices[j - 1], side)) / (2 * S.DS);
        if (g === g) m = m === m ? Math.max(m, g) : g;
      }
    return m;
  });
  for (const t of S.kerbTris) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = S.tris[t];
    const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
    const { al, ac } = S.place(mx, mz);
    if (!(al >= 0 && al <= S.judgeTo) || Math.abs(ac) > S.half) continue;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const area = Math.hypot(nx, ny, nz) / 2;
    if (area < 1e-4) continue;
    n++;
    const f = S.frameAt(al), gx = -nx / ny, gz = -nz / ny;
    const across = Math.abs(gx * f.cx + gz * f.cz), along = Math.abs(gx * f.ax + gz * f.az);
    const rs = roadSlope[Math.max(0, Math.min(S.slices.length - 1, Math.round(al / S.DS)))];
    // (Along: with no road read beside it, 1 in 20 as across.)
    const lim = rs === rs ? rs + 0.02 : 0.05;
    if (across > 0.05) bad.push({ x: +mx.toFixed(2), z: +mz.toFixed(2), over: +across.toFixed(3), what: 'kerb top tilted across' });
    else if (along > lim) bad.push({ x: +mx.toFixed(2), z: +mz.toFixed(2), over: +(along - lim + 0.05).toFixed(3), what: `kerb top ${along.toFixed(3)} along, roads ${rs === rs ? rs.toFixed(3) : '?'}` });
  }
  return onOut(bad, n, 'slope');
};

window.__checkONLine = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices, DT } = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  const has = (sl, i0, i1) => {
    for (let i = Math.max(0, i0); i <= Math.min(sl.pts.length - 1, i1); i++) {
      const p = sl.pts[i];
      if (p.yel === p.yel && p.yel - p.road >= -0.002 && p.yel - p.road <= 0.03) return true;
    }
    return false;
  };
  let first = -1;
  for (let k = 0; k < slices.length; k++) {
    const sl = slices[k];
    if (!sl.isle || !sl.judged) continue;
    if (first < 0) first = k;
    n += 2;
    const [i0, i1] = sl.isle;
    if (!has(sl, i0 - Math.round(0.5 / DT), i0 - Math.round(0.2 / DT))) bad.push({ ...onXZ(sl.pts[i0]), over: 1, what: 'no yellow line on the road beside the kerb (one side)' });
    if (!has(sl, i1 + Math.round(0.2 / DT), i1 + Math.round(0.5 / DT))) bad.push({ ...onXZ(sl.pts[i1]), over: 1, what: 'no yellow line on the road beside the kerb (other side)' });
  }
  // Round the point: on one of the slices up to 0.5 m ahead of it (the
  // point lies up to a slice's spacing before the first slice to cross it),
  // within 0.3 m of its middle.
  if (first > 0) {
    const tip = slices[first];
    const mid = Math.round((tip.isle[0] + tip.isle[1]) / 2);
    n++;
    let seen = false;
    for (let k = first - 1; k >= 0 && slices[first].a - slices[k].a <= 0.5 + 1e-6; k--) if (has(slices[k], mid - 12, mid + 12)) seen = true;
    if (!seen) bad.push({ ...onXZ(slices[first - 1].pts[mid]), over: 1, what: 'no yellow line round the point' });
  }
  // (And the line nowhere off the road: floating or sunk.)
  for (const sl of slices)
    for (const p of sl.judged ? sl.pts : [])
      if (p.yel === p.yel && p.kind === 0 && (p.yel - p.road > 0.03 || p.yel < p.y - 0.002)) bad.push({ ...onXZ(p), over: +Math.abs(p.yel - p.road).toFixed(3), what: 'yellow line off the road' });
  return onOut(bad, n);
};

window.__checkONAlong = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices } = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  for (let k = 1; k + 1 < slices.length && slices[k].judged; k++) {
    const A = slices[k - 1].pts, B = slices[k].pts, C = slices[k + 1].pts;
    for (let i = 0; i < B.length; i++) {
      const p = B[i];
      if (p.kind < 1 || A[i].kind !== p.kind || C[i].kind !== p.kind) continue;
      // (Not across a wall's line, where the slice beside may lie on the other side of it.)
      if (onWallBetween(slices[k], p.s - 0.03, p.s + 0.03) || onWallBetween(slices[k - 1], p.s - 0.03, p.s + 0.03) || onWallBetween(slices[k + 1], p.s - 0.03, p.s + 0.03)) continue;
      n++;
      const off = Math.abs(p.y - (A[i].y + C[i].y) / 2);
      if (off > 0.01) bad.push({ ...onXZ(p), over: +off.toFixed(3), what: `${['road', 'kerb', 'grass'][p.kind]} steps along` });
    }
  }
  return onOut(bad, n);
};

window.__checkONHoles = (S0) => {
  if (!globalThis.__osm.oneLine) return onOut([], 0);
  const { slices } = S0 ?? window.__onSlices();
  const bad = [];
  let n = 0;
  for (const sl of slices) {
    if (!sl.judged) continue;
    let i0 = -1, i1 = -1;
    for (let i = 0; i < sl.pts.length; i++) if (sl.pts[i].kind === 0) (i0 < 0 ? (i0 = i) : 0), (i1 = i);
    for (let i = i0 + 1; i0 >= 0 && i < i1; i++) {
      n++;
      if (sl.pts[i].kind < 0 && sl.pts[i].yel !== sl.pts[i].yel) bad.push({ ...onXZ(sl.pts[i]), over: 1, what: 'hole between the roads' });
    }
  }
  return onOut(bad, n);
};

// Every one-piece nose on the map, each in its own frame: its rows' middles
// from 3 m ahead of its point to 2 m past its seam, judged to 1.5 m past
// the seam (as N1 to 77 m), HALF its widest row's half and 2 m. name: the
// check's own name (Crease, Lawn, ...). Each nose's bad points carry its id.
window.__checkONAll = (name) => {
  const d = globalThis.__osm;
  if (!d.oneLine || (!d.noses && !window.__onFrames)) return onOut([], 0);
  // (A nose is known built once its tile is: every tile built first, or
  // only the noses of tiles some check before had built were asked.)
  if (!window.__onFrames) for (const k of d.farTiles()) d.tileAccs(k);
  window.__onFrames ??= d
    .noses()
    .filter((n) => n.built)
    .map((n) => {
      const f = d.noseInfo(n.id), M = f.mids;
      const t = [M[1][0] - M[0][0], M[1][1] - M[0][1]], tl = Math.hypot(...t), e = [M[M.length - 1][0] - M[M.length - 2][0], M[M.length - 1][1] - M[M.length - 2][1]], el = Math.hypot(...e);
      const line = [[M[0][0] - (t[0] / tl) * 3, M[0][1] - (t[1] / tl) * 3], ...M, [M[M.length - 1][0] + (e[0] / el) * 2, M[M.length - 1][1] + (e[1] / el) * 2]];
      let len = 0;
      for (let i = 1; i < line.length - 1; i++) len += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      return { id: n.id, line, half: Math.max(...f.rows.map((r) => r.w)) / 2 + 2, judgeTo: len + 1.5, hadYellow: f.hadYellow };
    });
  const bad = [];
  let n = 0;
  for (const F of window.__onFrames) {
    // (The yellow line only round noses whose roads had one: streets with
    // no edge lines have none round their islands either.)
    if (name === 'Line' && F.hadYellow === false) continue;
    const r = window['__checkON' + name](window.__onSlicesFor(F));
    n += r.samples;
    for (const b of r.worst) bad.push({ ...b, nose: F.id });
  }
  return onOut(bad, n);
};

// The seven, of every one-piece nose on the map (run.cjs).
for (const nm of ['Crease', 'Lawn', 'Faces', 'Tilt', 'Line', 'Along', 'Holes']) window['__checkONAll' + nm] = () => window.__checkONAll(nm);
