// Smoothness of heights along every road, and where pieces of a road meet
// (the user's limits, agreed 29 Nov 2026; plan section 4,
// https://claude.ai/artifact/R4FWF3VFQpowVod1emCv5K#smooth). In-page, with
// ?debug, after seams.js (it rides on what is drawn: __roadIndex(true)).
//
// Along the middle of every road, every 1 m, over what is drawn there:
//  - __checkSlopes: the climb over 10 m is no steeper than the road's limit:
//    expressways 4%, slip roads 5% (8% where cramped: counted apart, as
//    'cramped', and passed), other roads 8%.
//  - __checkSlopeChanges: the slope changes by no more than 1% per 10 m on
//    expressways, 2% on slip roads, 3% on other roads (a climb starts and
//    ends gently: no jolt, crest or dip you can feel).
//  - __checkJoinSlopes: where one road carries on into the next piece (two
//    pieces at a joint, the same road), the two meet at one height (2 cm)
//    and one slope (1%).
//  - __checkLostSurface: along the middle of every road, nowhere is no road
//    drawn near where the road should be (1.5 m under it to 1.2 m over it):
//    each such run is a step or a hole too big for the other checks to read.
//  - __checkTaperJoins: where a slip road runs beside another road with no
//    kerb between (a merge or a split), the two edges meet at one height
//    (2 cm) and climb at one slope (1%).
// Every road is read, streets too (the user's ask, 29 Nov: heights and joins
// on all roads), streets with the other roads' limits.
//
// And on what is drawn at the road's edges (after finish.js and outline.js):
//  - __checkKerbCorners: no kerb face or yellow edge line turns more than 10 degrees
//    within 1 m unless the turn is rounded (spread over its length, as an
//    arc is): a corner with the turn bunched up in one place is a fault. A
//    nose, one arc of 0.5 m radius or more, passes.
//  - __checkWallTops: along every wall, its top has no step over 2 cm, its
//    height grows no faster than 1 in 10, it starts and ends at zero, and no
//    wall stands where the drop is under 0.25 m (that is a kerb's job); and
//    no upright beside a road that is not a deck hangs clear of the ground
//    (a floating wall, S4).
//  - __checkLawnStrips: no strip of grass narrower than 0.3 m, and no piece
//    of grass shorter than 1 m (that space is paved instead).
(() => {
  const MAIN = /^(motorway|trunk)$/;
  const LINK = /_link$/;
  const NOT_ROAD = /^(footway|path|cycleway|steps|pedestrian|track|bridleway|corridor)$/;
  const limits = (cls) => (MAIN.test(cls) ? { slope: 0.04, cramped: 0.04, change: 0.01 } : LINK.test(cls) ? { slope: 0.05, cramped: 0.08, change: 0.02 } : { slope: 0.08, cramped: 0.08, change: 0.03 });
  const STEP = 1;
  const W = 10; // metres over which a slope is read

  window.__smoothScan = () => {
    if (window.__smoothScanned) return window.__smoothScanned;
    const d = globalThis.__osm;
    const { topAt } = window.__roadIndex(true);
    const out = { slope: [], change: [], join: [], lost: [], taper: [], n: 0, cramped: 0, taperN: 0, ends: new Map() };
    const seen = new Set();
    const push = (kind, e, i, x, z, v, lim, extra = {}) => {
      const key = `${kind}:${Math.round(x / 5)},${Math.round(z / 5)}`;
      if (seen.has(key)) return;
      seen.add(key);
      out[kind].push({ road: e.name || e.cls, cls: e.cls, i, x: +x.toFixed(1), z: +z.toFixed(1), value: +v.toFixed(4), over: +(v - lim).toFixed(4), ...extra });
    };
    const ground = (x, z) => Math.max(d.surfaceAt(x, z), d.WL + 0.15);
    d.edges.forEach((e, i) => {
      if (NOT_ROAD.test(e.cls) || d.JX.internal[i]) return;
      const P = d.EP[i], cum = d.ECUM[i];
      const len = cum[cum.length - 1];
      if (len < 2) return;
      const Y = d.hasProfile[i] ? d.deckY(i) : null;
      const lim = limits(e.cls);
      const ys = [], xs = [];
      let k = 0;
      for (let s = 0; s <= len; s += STEP) {
        while (k < P.length - 2 && cum[k + 1] <= s) k++;
        const sl = cum[k + 1] - cum[k] || 1;
        const u = Math.min(1, (s - cum[k]) / sl);
        const x = P[k][0] + (P[k + 1][0] - P[k][0]) * u;
        const z = P[k][1] + (P[k + 1][1] - P[k][1]) * u;
        const want = Y ? Y[k] + (Y[k + 1] - Y[k]) * u : ground(x, z);
        const y = topAt(x, z, want - 1.5, want + 1.2);
        ys.push(y);
        xs.push([x, z]);
      }
      const n = ys.length;
      // Runs with no road drawn where it should be.
      // (Only inside the world the tiles are built over, d.WB: past it nothing is ever drawn.)
      const WB = d.WB;
      const inWorld = (t) => xs[t][0] >= WB.minX && xs[t][0] <= WB.maxX && xs[t][1] >= WB.minZ && xs[t][1] <= WB.maxZ;
      const lost = (t) => ys[t] !== ys[t] && inWorld(t);
      for (let q = 0; q < n; q++) {
        if (!lost(q)) continue;
        let r = q;
        while (r + 1 < n && lost(r + 1)) r++;
        const m = (q + r) >> 1;
        // (On a bench only, window.__benchBoxes set: a run that reaches the
        // edge of the boxes the bench cuts out is the road running off the
        // bench. Nothing else is left out: a piece of road missing from the
        // middle of a map is the worst of these.)
        const B = window.__benchBoxes;
        if (B) {
          let off = false;
          for (let t = Math.max(0, q - 1); t <= Math.min(n - 1, r + 1) && !off; t++)
            off = !B.some((b) => Math.abs(xs[t][0] - b.x) <= b.r - 2 && Math.abs(xs[t][1] - b.z) <= b.r - 2);
          if (off) {
            q = r;
            continue;
          }
        }
        push('lost', e, i, xs[m][0], xs[m][1], (r - q + 1) * STEP, 0, { s: q * STEP, metres: (r - q + 1) * STEP });
        q = r;
      }
      const g = new Float64Array(n).fill(NaN);
      for (let q = W; q < n; q++) if (ys[q] === ys[q] && ys[q - W] === ys[q - W]) g[q - W / 2] = (ys[q] - ys[q - W]) / W;
      for (let q = 0; q < n; q++) {
        if (g[q] !== g[q]) continue;
        out.n++;
        const a = Math.abs(g[q]);
        if (a > lim.slope + 0.0005) {
          if (a <= lim.cramped + 0.0005) out.cramped++;
          else push('slope', e, i, xs[q][0], xs[q][1], a, lim.cramped, { s: q * STEP });
        }
        if (q >= W && g[q - W] === g[q - W]) {
          const c = Math.abs(g[q] - g[q - W]);
          if (c > lim.change + 0.0005) push('change', e, i, xs[q - W / 2][0], xs[q - W / 2][1], c, lim.change, { s: q * STEP });
        }
      }
      // Each end's height and slope, for the joins.
      const end = (q0, dir) => {
        let q = q0;
        while (q >= 0 && q < n && ys[q] !== ys[q]) q += dir;
        const q2 = q + dir * W;
        if (q < 0 || q >= n || q2 < 0 || q2 >= n || ys[q2] !== ys[q2]) return null;
        // (Slope leaving the joint, along the road away from it.)
        return { y: ys[q], g: (ys[q2] - ys[q]) / W, at: Math.abs(q - q0) * STEP };
      };
      out.ends.set(i, [end(0, 1), end(n - 1, -1)]);
    });
    // Joins: one road carrying on through a joint of two pieces.
    const done = new Set();
    d.edges.forEach((e, i) => {
      if (!out.ends.has(i)) return;
      for (const [side, j] of [[0, e.a], [1, e.b]]) {
        const o = d.throughOf(j, i);
        if (o === undefined || !out.ends.has(o) || done.has(`${Math.min(i, o)},${Math.max(i, o)},${j}`)) continue;
        done.add(`${Math.min(i, o)},${Math.max(i, o)},${j}`);
        const oe = d.edges[o];
        const A = out.ends.get(i)[side], B = out.ends.get(o)[oe.a === j ? 0 : 1];
        if (!A || !B || A.at > 0.5 || B.at > 0.5) continue;
        const lim = limits(MAIN.test(e.cls) && MAIN.test(oe.cls) ? e.cls : LINK.test(e.cls) ? e.cls : oe.cls);
        // (Leaving the joint both ways: one road climbing on through it has slopes of opposite sign.)
        const dy = Math.abs(A.y - B.y), dg = Math.abs(A.g + B.g);
        const P = d.EP[i][side ? d.EP[i].length - 1 : 0];
        if (dy > 0.02) push('join', e, i, P[0], P[1], dy, 0.02, { what: 'height', with: o });
        else if (dg > 0.01) push('join', e, i, P[0], P[1], dg, 0.01, { what: 'slope', with: o });
      }
    });
    // Merges and splits: along every slip road, each side, where another
    // road's ground starts right at its edge, the drawn surface either side
    // of that edge (5 cm in, 5 cm out): one height, and one slope along the
    // road (read over 10 m).
    if (window.__finishIndex) {
      const F = window.__finishIndex();
      d.edges.forEach((e, i) => {
        if (!LINK.test(e.cls) || d.JX.internal[i]) return;
        const P = d.EP[i], cum = d.ECUM[i];
        const len = cum[cum.length - 1];
        let k = 0;
        for (let s = 0; s <= len; s += STEP) {
          while (k < P.length - 2 && cum[k + 1] <= s) k++;
          const sl = cum[k + 1] - cum[k] || 1;
          const u = Math.min(1, (s - cum[k]) / sl);
          const x = P[k][0] + (P[k + 1][0] - P[k][0]) * u, z = P[k][1] + (P[k + 1][1] - P[k][1]) * u;
          const tx = (P[k + 1][0] - P[k][0]) / sl, tz = (P[k + 1][1] - P[k][1]) / sl;
          const half = d.halfAtE(i, k) + (d.halfAtE(i, k + 1) - d.halfAtE(i, k)) * u;
          const y0 = F.asphaltAt(x, z, d.hasProfile[i] ? d.deckY(i)[k] : d.surfaceAt(x, z), 1.5);
          if (y0 !== y0) continue;
          for (const f of [-1, 1]) {
            const at = (o, along, y, tol) => F.asphaltAt(x + tz * f * o + tx * along, z - tx * f * o + tz * along, y, tol);
            const other = F.roadAt(x + tz * f * (half + 0.3), z - tx * f * (half + 0.3), i, k);
            if (other < 0 || other === i || d.JX.internal[other]) continue;
            // (A kerb between them anywhere near the edge: two roads side by side, not a merge.)
            let kerb = false;
            for (let o = half - 0.6; o <= half + 0.6 && !kerb; o += 0.1)
              kerb = F.flatAt(x + tz * f * o, z - tx * f * o).some((p) => p.kind === 'kerb');
            if (kerb) continue;
            const yi = at(half - 0.05, 0, y0, 0.5);
            if (yi !== yi) continue;
            const yo = at(half + 0.05, 0, yi, 0.5);
            // (Nothing beside it within 0.5 m of its height: a kerb or a wall between, not a merge.)
            if (yo !== yo) continue;
            out.taperN++;
            const gi = (at(half - 0.05, 5, yi, 0.6) - at(half - 0.05, -5, yi, 0.6)) / 10;
            const go = (at(half + 0.05, 5, yo, 0.6) - at(half + 0.05, -5, yo, 0.6)) / 10;
            const dy = Math.abs(yi - yo), dg = Math.abs(gi - go);
            const xx = x + tz * f * half, zz = z - tx * f * half;
            if (dy > 0.02) push('taper', e, i, xx, zz, dy, 0.02, { what: 'height', with: other });
            else if (dg > 0.01) push('taper', e, i, xx, zz, dg, 0.01, { what: 'slope', with: other });
          }
        }
      });
    }
    for (const kind of ['slope', 'change', 'join', 'lost', 'taper']) out[kind].sort((a, b) => b.over - a.over);
    return (window.__smoothScanned = out);
  };
  const report = (kind, unit) => (all = false) => {
    const r = window.__smoothScan();
    return { samples: kind === 'taper' ? r.taperN : r.n, bad: r[kind].length, worst: all ? r[kind] : r[kind].slice(0, 40), unit, cramped: kind === 'slope' ? r.cramped : undefined };
  };
  window.__checkSlopes = report('slope', 'spots');
  window.__checkSlopeChanges = report('change', 'spots');
  window.__checkJoinSlopes = report('join', 'joints');
  window.__checkLostSurface = report('lost', 'runs');
  window.__checkTaperJoins = report('taper', 'spots');
})();

// Lines drawn at the road's edges: kerbs, edge lines, wall tops, lawns.
(() => {
  const mm = (x, z) => `${Math.round(x * 1000)},${Math.round(z * 1000)}`;
  const segKey = (e) => {
    const a = mm(e[0], e[2]), b = mm(e[3], e[5]);
    return a < b ? a + '|' + b : b + '|' + a;
  };
  /** Open edges of the kinds' meshes over the whole map, those two tiles share left out. [x0,y0,z0,x1,y1,z1,cx,cz] */
  const openEdges = (kinds) => {
    const all = [];
    window.__eachMesh(kinds, (_k, _kind, pos, idx) => {
      for (const e of window.__openEdges(pos, idx)) all.push(e);
    });
    const count = new Map();
    for (const e of all) count.set(segKey(e), (count.get(segKey(e)) ?? 0) + 1);
    return all.filter((e) => count.get(segKey(e)) === 1);
  };
  /** Segments joined end to end into lines, through corners where exactly two meet. Each line: [[x,y,z], ...] */
  const chains = (segs) => {
    const at = new Map();
    segs.forEach((e, q) => {
      for (const k of [mm(e[0], e[2]), mm(e[3], e[5])]) (at.get(k) ?? at.set(k, []).get(k)).push(q);
    });
    const used = new Uint8Array(segs.length);
    const out = [];
    const walk = (q, fromEnd) => {
      // (fromEnd: the corner we start at, 0 or 1.)
      const pts = [];
      let e = segs[q];
      let cur = fromEnd;
      pts.push(cur ? [e[3], e[4], e[5]] : [e[0], e[1], e[2]]);
      for (;;) {
        used[q] = 1;
        const nx = cur ? [e[0], e[1], e[2]] : [e[3], e[4], e[5]];
        pts.push(nx);
        const l = at.get(mm(nx[0], nx[2]));
        if (!l || l.length !== 2) break;
        const r = l[0] === q ? l[1] : l[0];
        if (used[r]) break;
        q = r;
        e = segs[q];
        cur = mm(e[0], e[2]) === mm(nx[0], nx[2]) ? 0 : 1;
      }
      return pts;
    };
    // Start at loose ends first, then whatever loops are left.
    segs.forEach((e, q) => {
      if (used[q]) return;
      for (const [end, k] of [[0, mm(e[0], e[2])], [1, mm(e[3], e[5])]])
        if (!used[q] && at.get(k).length !== 2) out.push(walk(q, end));
    });
    segs.forEach((_e, q) => {
      if (!used[q]) out.push(walk(q, 0));
    });
    return out;
  };
  /** A line resampled every h metres along the ground: [[x, y, z, s], ...] */
  const resample = (P, h) => {
    const out = [];
    let s = 0, next = 0;
    for (let k = 0; k + 1 < P.length; k++) {
      const a = P[k], b = P[k + 1];
      const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
      while (next <= s + L) {
        const u = L ? (next - s) / L : 0;
        out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, next]);
        next += h;
      }
      s += L;
    }
    return out;
  };
  const angle = (a, b) => {
    let t = b - a;
    while (t > Math.PI) t -= 2 * Math.PI;
    while (t < -Math.PI) t += 2 * Math.PI;
    return t;
  };
  const deg = (r) => (r * 180) / Math.PI;
  const done = (pts, cell, unit) => (all) => {
    const F = window.__finishIndex();
    const bad = F.places(pts, cell);
    return { samples: pts.samples, bad: bad.length, worst: all ? bad : bad.slice(0, 40), unit };
  };

  // Kerbs and edge lines: no corner. Along each line every 0.1 m, the turn
  // across 1 m; where that is over 10 degrees, how much of it falls in the
  // middle 0.3 m. On an arc that is 30%; on a corner, nearly all of it. Over
  // 60% is a corner. (Kerb ribbons' and lines' own square ends, a side
  // turning across the ribbon's width, are where a line stops, not a corner:
  // turns of 60 degrees or more at a point with an edge under 0.4 m beside
  // it are left out.)
  window.__checkKerbCorners = (all = false) => {
    if (window.__kerbCornersDone) return window.__kerbCornersDone(all);
    const H = 0.1;
    const pts = [];
    let n = 0;
    const F = window.__finishIndex();
    // (A kerb's face: its side towards the road, with road just past it. Its
    // back, towards the grass, runs round a nose's tip tighter than the face
    // by the kerb's width.)
    const face = (e) => {
      const L = Math.hypot(e[3] - e[0], e[5] - e[2]);
      if (L < 1e-4) return false;
      let nx = -(e[5] - e[2]) / L, nz = (e[3] - e[0]) / L;
      if ((e[6] - e[0]) * nx + (e[7] - e[2]) * nz > 0) (nx = -nx), (nz = -nz);
      const h = F.asphaltAt((e[0] + e[3]) / 2 + nx * 0.06, (e[2] + e[5]) / 2 + nz * 0.06, (e[1] + e[4]) / 2, 0.3);
      return h === h;
    };
    for (const [kinds, what] of [[['kerb'], 'kerb'], [['yellow'], 'edge line']]) {
      const E = openEdges(kinds);
      for (const P of chains(what === 'kerb' ? E.filter(face) : E)) {
        // (Short pieces: dashes and arrows, not lines.)
        let len = 0;
        for (let k = 0; k + 1 < P.length; k++) len += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][2] - P[k][2]);
        if (len < 3) continue;
        // (Each square end: a corner where an edge under 0.4 m turns 60 degrees or more.)
        const ends = [];
        for (let k = 1; k + 1 < P.length; k++) {
          const a = P[k - 1], b = P[k], c = P[k + 1];
          const l1 = Math.hypot(b[0] - a[0], b[2] - a[2]), l2 = Math.hypot(c[0] - b[0], c[2] - b[2]);
          if (Math.min(l1, l2) > 0.4) continue;
          const t = Math.abs(angle(Math.atan2(b[2] - a[2], b[0] - a[0]), Math.atan2(c[2] - b[2], c[0] - b[0])));
          if (t >= Math.PI / 3) ends.push([b[0], b[2]]);
        }
        const R = resample(P, H);
        const hd = [];
        for (let k = 0; k + 1 < R.length; k++) hd.push(Math.atan2(R[k + 1][2] - R[k][2], R[k + 1][0] - R[k][0]));
        const span = (a, b) => (a < 0 || b >= hd.length ? NaN : angle(hd[a], hd[b]));
        for (let k = 5; k + 5 < hd.length; k++) {
          n++;
          const wide = span(k - 5, k + 4); // across 1 m
          if (!(Math.abs(wide) > (10 * Math.PI) / 180)) continue;
          const mid = span(k - 2, k + 1); // the middle 0.3 m
          const share = mid / wide;
          if (share <= 0.6) continue;
          const [x, , z] = R[k];
          // (A ribbon's rounded end: the line turns right round, within its own width.)
          const a = R[Math.max(0, k - 10)], c = R[Math.min(R.length - 1, k + 10)];
          if (Math.abs(span(Math.max(0, k - 10), Math.min(hd.length - 1, k + 9))) > (150 * Math.PI) / 180 && Math.hypot(a[0] - c[0], a[2] - c[2]) < 0.6) continue;
          if (ends.some(([ex, ez]) => Math.hypot(ex - x, ez - z) < 0.6)) continue;
          pts.push({ what, x: +x.toFixed(1), z: +z.toFixed(1), value: +deg(Math.abs(wide)).toFixed(0), share: +share.toFixed(2) });
        }
      }
    }
    pts.samples = n;
    window.__kerbCornersDone = done(pts, 2, 'corners');
    return window.__kerbCornersDone(all);
  };

  // Walls: every upright sheet of deck that stands at the edge of a road
  // above the ground (not a parapet on a deck: those stand on the deck, with
  // the road at their foot), joined end to end into walls, each read at its
  // corners: its top and how tall it stands there.
  window.__checkWallTops = (all = false) => {
    if (window.__wallTopsDone) return window.__wallTopsDone(all);
    const F = window.__finishIndex();
    const d = globalThis.__osm;
    const segs = [];
    const every = [];
    const floating = [];
    const lowAt = new Map();
    // (Every deck road's middle line, its half width and height, on a 8 m
    // grid: is there a deck's edge here, at about this height?)
    const DG = new Map();
    d.edges.forEach((e, i) => {
      if (!d.isDeck[i]) return;
      const P = d.EP[i];
      for (let k = 0; k + 1 < P.length; k++) {
        const h = Math.max(d.halfAtE(i, k), d.halfAtE(i, k + 1)) + 2;
        for (let a = Math.floor((Math.min(P[k][0], P[k + 1][0]) - h) / 8); a <= Math.floor((Math.max(P[k][0], P[k + 1][0]) + h) / 8); a++)
          for (let b = Math.floor((Math.min(P[k][1], P[k + 1][1]) - h) / 8); b <= Math.floor((Math.max(P[k][1], P[k + 1][1]) + h) / 8); b++) (DG.get(a * 100003 + b) ?? DG.set(a * 100003 + b, []).get(a * 100003 + b)).push(i, k);
      }
    });
    const deckAt = (x, z, top) => {
      const l = DG.get(Math.floor(x / 8) * 100003 + Math.floor(z / 8)) ?? [];
      for (let q = 0; q < l.length; q += 2) {
        const i = l[q], k = l[q + 1], P = d.EP[i], Y = d.hasProfile[i] ? d.deckY(i) : null;
        const vx = P[k + 1][0] - P[k][0], vz = P[k + 1][1] - P[k][1];
        const u = Math.max(0, Math.min(1, ((x - P[k][0]) * vx + (z - P[k][1]) * vz) / (vx * vx + vz * vz || 1)));
        const h = d.halfAtE(i, k) + (d.halfAtE(i, k + 1) - d.halfAtE(i, k)) * u;
        if (Math.hypot(x - P[k][0] - vx * u, z - P[k][1] - vz * u) > h + 2) continue;
        if (!Y || Math.abs(Y[k] + (Y[k + 1] - Y[k]) * u - top) < 2.5) return true;
      }
      return false;
    };
    // (The island walls too: drawn apart from the deck, as lawnWall.)
    const own = [];
    window.__eachMesh(['lawnWall'], (_k, _kind, pos, idx) => {
      for (let q = 0; q < idx.length; q += 3) {
        const v = [idx[q] * 3, idx[q + 1] * 3, idx[q + 2] * 3];
        const det = (pos[v[1] + 2] - pos[v[2] + 2]) * (pos[v[0]] - pos[v[2]]) + (pos[v[2]] - pos[v[1]]) * (pos[v[0] + 2] - pos[v[2] + 2]);
        if (Math.abs(det) > 1e-4) continue;
        let best = 0, sg = null;
        for (let e = 0; e < 3; e++) {
          const p = v[e], nn = v[(e + 1) % 3];
          const l = Math.hypot(pos[nn] - pos[p], pos[nn + 2] - pos[p + 2]);
          if (l > best) (best = l), (sg = [pos[p], pos[p + 2], pos[nn], pos[nn + 2]]);
        }
        if (best < 0.01) continue;
        const ys = v.map((p) => pos[p + 1]);
        own.push({ x0: sg[0], z0: sg[1], x1: sg[2], z1: sg[3], lo: Math.min(...ys), hi: Math.max(...ys), c: v.map((p) => [pos[p], pos[p + 1], pos[p + 2]]), island: true });
      }
    });
    for (const s of F.sheets.concat(F.shortSheets, own)) {
      const end = (x, z) => {
        const ys = s.c.filter((c) => Math.abs(c[0] - x) < 1e-3 && Math.abs(c[2] - z) < 1e-3).map((c) => c[1]);
        return ys.length ? [Math.min(...ys), Math.max(...ys)] : [s.lo, s.hi];
      };
      const a = end(s.x0, s.z0), b = end(s.x1, s.z1);
      every.push(s);
      // (A parapet: road at its foot.)
      const mx = (s.x0 + s.x1) / 2, mz = (s.z0 + s.z1) / 2;
      const foot = F.asphaltAt(mx, mz, s.lo, 0.15);
      if (foot === foot) continue;
      // (A deck's side, hanging clear of the ground: a beam, not a wall. But
      // only beside a deck: beside a road on the ground, or on its bank, an
      // upright hanging clear of the ground is a floating wall (S4).)
      // (The ground at its foot: on its low side, 0.5 m out. At the wall's own
      // line the ground is the road's bank, up at the road.)
      const L1 = Math.hypot(s.x1 - s.x0, s.z1 - s.z0) || 1;
      const low = (x, z) => Math.min(d.heightAt(x - ((s.z1 - s.z0) / L1) * 0.5, z + ((s.x1 - s.x0) / L1) * 0.5), d.heightAt(x + ((s.z1 - s.z0) / L1) * 0.5, z - ((s.x1 - s.x0) / L1) * 0.5));
      const gap = s.lo - low(mx, mz);
      if (gap > 0.3) {
        const L0 = Math.hypot(s.x1 - s.x0, s.z1 - s.z0) || 1;
        const ux = -(s.z1 - s.z0) / L0, uz = (s.x1 - s.x0) / L0;
        let road = false;
        for (const f of [-1.5, -0.7, 0.7, 1.5]) if (F.roadAt(mx + ux * f, mz + uz * f, -1, -1) >= 0) road = true;
        // (Clear of the ground on both sides, not just its low one; and taller
        // than a deck's edge beam, about 1.2 m deep, which runs clear of the
        // ground on every span, a raised road's too.)
        const both = s.lo - Math.max(d.heightAt(mx - ux * 0.5, mz - uz * 0.5), d.heightAt(mx + ux * 0.5, mz + uz * 0.5));
        // (A span is fine where it clears the headroom, 4.8 m, or carries the
        // road over another one. Lower, over nothing, the space under it is a
        // gap you see through, where a bank or a wall to the ground belongs:
        // the nose bench's N2-wall, 3.7 m up.)
        let under = false;
        for (const f of [-3, -1.5, 0, 1.5, 3]) {
          const gx = mx + ux * f, gz = mz + uz * f, h = F.asphaltAt(gx, gz, d.heightAt(gx, gz), 1);
          if (h === h && h < s.lo - 2) under = true;
        }
        if (road && L0 >= 0.3 && both > 0.3 && !under && (s.hi - s.lo > 1.5 ? !deckAt(mx, mz, s.hi) : both < 4.8))
          floating.push({ what: s.hi - s.lo > 1.5 ? 'floating wall' : 'low span over nothing', x: +mx.toFixed(1), z: +mz.toFixed(1), value: +both.toFixed(2) });
        continue;
      }
      // (A wall holds up a road's edge: road level with its top, on one side
      // or the other. A pier's top meets a deck's underside, the road 1 m and
      // more above it.)
      const L = Math.hypot(s.x1 - s.x0, s.z1 - s.z0) || 1;
      const nx = -(s.z1 - s.z0) / L, nz = (s.x1 - s.x0) / L;
      // (Road on both sides, at its top: it stands under a deck, a pier.)
      const side = [-1, 1].map((g) => [0.5, 1].some((f) => {
        const h = F.asphaltAt(mx + nx * f * g, mz + nz * f * g, s.hi, 0.4);
        return h === h;
      }));
      if (!s.island && (side[0] === side[1])) continue;
      segs.push([s.x0, a[1], s.z0, s.x1, b[1], s.z1, a[0], b[0]]);
      for (const [x, z] of [[s.x0, s.z0], [s.x1, s.z1]]) lowAt.set(mm(x, z), Math.min(lowAt.get(mm(x, z)) ?? Infinity, low(x, z)));
    }
    // (Every upright, on a 4 m grid: where a wall stops, does another carry on?)
    const G = new Map();
    every.forEach((s, q) => {
      for (let i = Math.floor(Math.min(s.x0, s.x1) / 4); i <= Math.floor(Math.max(s.x0, s.x1) / 4); i++)
        for (let j = Math.floor(Math.min(s.z0, s.z1) / 4); j <= Math.floor(Math.max(s.z0, s.z1) / 4); j++) (G.get(i * 100003 + j) ?? G.set(i * 100003 + j, []).get(i * 100003 + j)).push(q);
    });
    // (How many uprights meet at each corner, the two faces of one sheet counted once.)
    const meet = new Map();
    for (const s of every) {
      const k = segKey([s.x0, 0, s.z0, s.x1, 0, s.z1]);
      for (const v of [mm(s.x0, s.z0), mm(s.x1, s.z1)]) (meet.get(v) ?? meet.set(v, new Set()).get(v)).add(k);
    }
    const carriesOn = (x, z, top) => {
      // (Another upright meets it there: a deck's beam carries on from it, or its end face.)
      if ((meet.get(mm(x, z))?.size ?? 0) > 1) return true;
      for (let i = Math.floor((x - 0.7) / 4); i <= Math.floor((x + 0.7) / 4); i++)
        for (let j = Math.floor((z - 0.7) / 4); j <= Math.floor((z + 0.7) / 4); j++)
          for (const q of G.get(i * 100003 + j) ?? []) {
            const s = every[q];
            if (s.hi < top - 0.35) continue;
            const dx = s.x1 - s.x0, dz = s.z1 - s.z0, L2 = dx * dx + dz * dz || 1;
            const u = Math.max(0, Math.min(1, ((x - s.x0) * dx + (z - s.z0) * dz) / L2));
            const dd = Math.hypot(s.x0 + dx * u - x, s.z0 + dz * u - z);
            const atEnd = Math.min(Math.hypot(s.x0 - x, s.z0 - z), Math.hypot(s.x1 - x, s.z1 - z)) <= 0.02;
            if ((dd > 0.02 && dd < 0.7) || (dd <= 0.02 && !atEnd)) return true;
          }
      // (Or its top meets a road's surface there, flush: the road carries on past it.)
      for (const [dx, dz] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
        const h = F.asphaltAt(x + dx, z + dz, top, 0.35);
        if (h === h && top - h < 0.25) return true;
      }
      return false;
    };
    // (Each corner's foot, by where it stands.)
    const footAt = new Map();
    for (const e of segs) {
      for (const [x, z, lo] of [[e[0], e[2], e[6]], [e[3], e[5], e[7]]]) {
        const k = mm(x, z);
        footAt.set(k, Math.min(footAt.get(k) ?? Infinity, lo));
      }
    }
    const pts = [];
    let n = 0;
    const tall = (p) => p[1] - Math.max(footAt.get(mm(p[0], p[2])) ?? p[1], lowAt.get(mm(p[0], p[2])) ?? d.heightAt(p[0], p[2]));
    // (Sheets two deep, a wall's two faces, give the same line twice: keep one.)
    const uniq = new Map();
    for (const e of segs) {
      const k = segKey(e);
      const o = uniq.get(k);
      if (!o || e[1] + e[4] > o[1] + o[4]) uniq.set(k, e);
    }
    for (const P of chains([...uniq.values()])) {
      let len = 0;
      for (let k = 0; k + 1 < P.length; k++) len += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][2] - P[k][2]);
      if (len < 0.3) continue;
      const hs = P.map(tall);
      n += P.length;
      // No wall where the drop is under 0.25 m.
      const top = Math.max(...hs);
      if (top < 0.25 && top > 0.03) pts.push({ what: 'wall under a kerb', x: +P[0][0].toFixed(1), z: +P[0][2].toFixed(1), value: +top.toFixed(2) });
      // Starts and ends at zero (a closed loop has no ends).
      const loop = mm(P[0][0], P[0][2]) === mm(P[P.length - 1][0], P[P.length - 1][2]);
      if (!loop)
        for (const k of [0, P.length - 1])
          if (hs[k] > 0.1 && !carriesOn(P[k][0], P[k][2], P[k][1])) pts.push({ what: 'square end', x: +P[k][0].toFixed(1), z: +P[k][2].toFixed(1), value: +hs[k].toFixed(2) });
      // Along it: no step in the top, height growing no faster than 1 in 10 (over 1 m or more).
      let s = 0;
      const S = [0];
      for (let k = 0; k + 1 < P.length; k++) S.push((s += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][2] - P[k][2])));
      for (let k = 0; k + 1 < P.length; k++) {
        const L = S[k + 1] - S[k];
        const dy = Math.abs(P[k + 1][1] - P[k][1]);
        if (L < 0.02 && dy > 0.02) pts.push({ what: 'step in the top', x: +P[k][0].toFixed(1), z: +P[k][2].toFixed(1), value: +dy.toFixed(2) });
        let m = k + 1;
        while (m < P.length - 1 && S[m] - S[k] < 1) m++;
        if (S[m] - S[k] >= 1) {
          const g = Math.abs(hs[m] - hs[k]) / (S[m] - S[k]);
          if (g > 0.1 + 0.005) pts.push({ what: 'grows too fast', x: +P[k][0].toFixed(1), z: +P[k][2].toFixed(1), value: +g.toFixed(2) });
        }
      }
    }
    pts.push(...floating);
    pts.samples = n;
    window.__wallTopsDone = done(pts, 2, 'places');
    return window.__wallTopsDone(all);
  };

  // Lawn: from each lawn edge, every 0.1 m, straight in across the grass:
  // the far edge no nearer than 0.3 m. And every piece of lawn at least 1 m
  // long.
  window.__checkLawnStrips = (all = false, THIN = 0.3, SHORT = 1) => {
    if (window.__lawnStripsDone) return window.__lawnStripsDone(all);
    // (The lawn is drawn on a 1 m grid whose cells do not always share
    // corners: an open edge is the lawn's real edge only where there is no
    // lawn just past it.)
    const T = [];
    const TG = new Map();
    window.__eachMesh(['lawn'], (_k, _kind, pos, idx) => {
      for (let q = 0; q < idx.length; q += 3) {
        const t = [0, 1, 2].flatMap((c) => [pos[idx[q + c] * 3], pos[idx[q + c] * 3 + 2]]);
        const n = T.length;
        T.push(t);
        for (let i = Math.floor(Math.min(t[0], t[2], t[4])); i <= Math.floor(Math.max(t[0], t[2], t[4])); i++)
          for (let j = Math.floor(Math.min(t[1], t[3], t[5])); j <= Math.floor(Math.max(t[1], t[3], t[5])); j++) (TG.get(i * 100003 + j) ?? TG.set(i * 100003 + j, []).get(i * 100003 + j)).push(n);
      }
    });
    const lawnAt = (x, z) => {
      for (const q of TG.get(Math.floor(x) * 100003 + Math.floor(z)) ?? []) {
        const t = T[q];
        const d0 = (t[3] - t[5]) * (t[0] - t[4]) + (t[4] - t[2]) * (t[1] - t[5]);
        if (Math.abs(d0) < 1e-9) continue;
        const l1 = ((t[3] - t[5]) * (x - t[4]) + (t[4] - t[2]) * (z - t[5])) / d0;
        const l2 = ((t[5] - t[1]) * (x - t[4]) + (t[0] - t[4]) * (z - t[5])) / d0;
        if (l1 >= -1e-6 && l2 >= -1e-6 && 1 - l1 - l2 >= -1e-6) return true;
      }
      return false;
    };
    const E = openEdges(['lawn']).filter((e) => {
      const L = Math.hypot(e[3] - e[0], e[5] - e[2]);
      if (L < 1e-4) return false;
      let nx = -(e[5] - e[2]) / L, nz = (e[3] - e[0]) / L;
      if ((e[6] - e[0]) * nx + (e[7] - e[2]) * nz > 0) (nx = -nx), (nz = -nz);
      const mx = (e[0] + e[3]) / 2, mz = (e[2] + e[5]) / 2;
      return !lawnAt(mx + nx * 0.02, mz + nz * 0.02);
    });
    const C = 1;
    const grid = new Map();
    E.forEach((e, q) => {
      const x0 = Math.floor(Math.min(e[0], e[3]) / C), x1 = Math.floor(Math.max(e[0], e[3]) / C);
      const z0 = Math.floor(Math.min(e[2], e[5]) / C), z1 = Math.floor(Math.max(e[2], e[5]) / C);
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) (grid.get(i * 100003 + j) ?? grid.set(i * 100003 + j, []).get(i * 100003 + j)).push(q);
    });
    const pts = [];
    let n = 0;
    E.forEach((e, q) => {
      const L = Math.hypot(e[3] - e[0], e[5] - e[2]);
      if (L < 0.05) return;
      const ux = (e[3] - e[0]) / L, uz = (e[5] - e[2]) / L;
      // (Inward: towards the triangle's third corner.)
      let nx = -uz, nz = ux;
      if ((e[6] - e[0]) * nx + (e[7] - e[2]) * nz < 0) (nx = -nx), (nz = -nz);
      for (let s = 0.05; s < L; s += 0.1) {
        n++;
        const x = e[0] + ux * s, z = e[2] + uz * s;
        let hit = Infinity;
        const near = new Set();
        for (let i = Math.floor((x - THIN) / C); i <= Math.floor((x + THIN) / C); i++)
          for (let j = Math.floor((z - THIN) / C); j <= Math.floor((z + THIN) / C); j++) for (const r of grid.get(i * 100003 + j) ?? []) near.add(r);
        for (const r of near) {
          if (r === q) continue;
          const f = E[r];
          // Ray (x,z)+t(nx,nz) against segment f.
          const fx = f[3] - f[0], fz = f[5] - f[2];
          const den = nx * fz - nz * fx;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((f[0] - x) * fz - (f[2] - z) * fx) / den;
          const u = ((f[0] - x) * nz - (f[2] - z) * nx) / den;
          // (A neighbour sharing this edge's corner meets it at t = 0: start past 2 cm.)
          if (u < 0 || u > 1 || t < 0.02) continue;
          hit = Math.min(hit, t);
        }
        if (hit < THIN) pts.push({ what: 'narrow', x: +x.toFixed(1), z: +z.toFixed(1), value: +hit.toFixed(2) });
      }
    });
    // Pieces of lawn: edges joined into outlines; an outline whose longest
    // reach across is under 1 m, and not a hole in a bigger piece (a hole's
    // corners run the other way round), is a piece too short.
    for (const P of chains(E)) {
      if (mm(P[0][0], P[0][2]) !== mm(P[P.length - 1][0], P[P.length - 1][2])) continue;
      let reach = 0;
      // (A hole in the lawn has no lawn inside it.)
      const ix = P.reduce((s, p) => s + p[0], 0) / P.length, iz = P.reduce((s, p) => s + p[2], 0) / P.length;
      if (!lawnAt(ix, iz)) continue;
      for (const a of P) for (const b of P) reach = Math.max(reach, Math.hypot(a[0] - b[0], a[2] - b[2]));
      if (reach >= SHORT) continue;
      const cx = P.reduce((s, p) => s + p[0], 0) / P.length, cz = P.reduce((s, p) => s + p[2], 0) / P.length;
      pts.push({ what: 'short piece', x: +cx.toFixed(1), z: +cz.toFixed(1), value: +reach.toFixed(2) });
    }
    // (Narrow first: a smaller gap is worse.)
    pts.sort((a, b) => a.value - b.value);
    pts.samples = n;
    window.__lawnStripsDone = done(pts, 2, 'places');
    return window.__lawnStripsDone(all);
  };
})();

