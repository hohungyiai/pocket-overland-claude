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
// Streets (residential, service and smaller) are left out: they follow the
// made-up hills, and their own limit is the car's (drive.js).
(() => {
  const MAIN = /^(motorway|trunk)$/;
  const LINK = /_link$/;
  const ROAD = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;
  const limits = (cls) => (MAIN.test(cls) ? { slope: 0.04, cramped: 0.04, change: 0.01 } : LINK.test(cls) ? { slope: 0.05, cramped: 0.08, change: 0.02 } : { slope: 0.08, cramped: 0.08, change: 0.03 });
  const STEP = 1;
  const W = 10; // metres over which a slope is read

  window.__smoothScan = () => {
    if (window.__smoothScanned) return window.__smoothScanned;
    const d = globalThis.__osm;
    const { topAt } = window.__roadIndex(true);
    const out = { slope: [], change: [], join: [], n: 0, cramped: 0, ends: new Map() };
    const seen = new Set();
    const push = (kind, e, i, x, z, v, lim, extra = {}) => {
      const key = `${kind}:${Math.round(x / 5)},${Math.round(z / 5)}`;
      if (seen.has(key)) return;
      seen.add(key);
      out[kind].push({ road: e.name || e.cls, cls: e.cls, i, x: +x.toFixed(1), z: +z.toFixed(1), value: +v.toFixed(4), over: +(v - lim).toFixed(4), ...extra });
    };
    const ground = (x, z) => Math.max(d.surfaceAt(x, z), d.WL + 0.15);
    d.edges.forEach((e, i) => {
      if (!ROAD.test(e.cls) || d.JX.internal[i]) return;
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
    for (const kind of ['slope', 'change', 'join']) out[kind].sort((a, b) => b.over - a.over);
    return (window.__smoothScanned = out);
  };
  const report = (kind, unit) => (all = false) => {
    const r = window.__smoothScan();
    return { samples: r.n, bad: r[kind].length, worst: all ? r[kind] : r[kind].slice(0, 40), unit, cramped: kind === 'slope' ? r.cramped : undefined };
  };
  window.__checkSlopes = report('slope', 'spots');
  window.__checkSlopeChanges = report('change', 'spots');
  window.__checkJoinSlopes = report('join', 'joints');
})();
