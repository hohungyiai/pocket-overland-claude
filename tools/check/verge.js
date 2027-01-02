// In-page check (run with ?debug) on the verge: the ground eased up to a
// kerbless road edge (see 'verge' in osmcity.ts), as drawn.
//
// __checkVergeFolds: the verge never folds over on itself: wherever two of
//   its triangles share a side, they lie on either side of it, not one over
//   the other. Each triangle is turned to face up as it is drawn, so a piece
//   that crosses itself shows no face turned down; it folds instead (where
//   the edge turns in toward the slope, a piece's foot by the turn lay back
//   past its other foot, -614.0,674.7 on a cycle path's ramp, which the
//   footpath check reads; the grass verge's pieces no check read).

window.__checkVergeFolds = (all = false) => {
  const d = globalThis.__osm;
  const pts = [];
  let n = 0;
  for (const k of d.farTiles()) {
    const r = d.tileAccs(k).verge;
    if (!r) continue;
    const { pos, idx } = r;
    const sideOf = new Map();
    for (let q = 0; q < idx.length; q += 3)
      for (let e = 0; e < 3; e++) {
        const a = idx[q + e], b = idx[q + ((e + 1) % 3)], o = idx[q + ((e + 2) % 3)];
        const key = a < b ? a * 4194304 + b : b * 4194304 + a;
        (sideOf.get(key) ?? sideOf.set(key, []).get(key)).push([a, b, o]);
      }
    for (const l of sideOf.values()) {
      if (l.length !== 2) continue;
      const [[a, b, o1], [, , o2]] = l;
      const ax = pos[a * 3], az = pos[a * 3 + 2], bx = pos[b * 3], bz = pos[b * 3 + 2];
      if (ax < d.WB.minX + 4 || ax > d.WB.maxX - 4 || az < d.WB.minZ + 4 || az > d.WB.maxZ - 4) continue;
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 1e-3) continue;
      const s = (o) => ((bx - ax) * (pos[o * 3 + 2] - az) - (bz - az) * (pos[o * 3] - ax)) / L;
      const s1 = s(o1), s2 = s(o2);
      n++;
      // (By more than a centimetre each side, as the footpath check.)
      if (s1 * s2 > 0 && Math.min(Math.abs(s1), Math.abs(s2)) > 0.01) pts.push({ x: +((ax + bx) / 2).toFixed(1), z: +((az + bz) / 2).toFixed(1), y: +pos[a * 3 + 1].toFixed(1), value: +Math.min(Math.abs(s1), Math.abs(s2)).toFixed(2), what: 'folded' });
    }
  }
  const bad = window.__finishIndex().places(pts, 3);
  return { samples: n, bad: bad.length, worst: all ? bad : bad.slice(0, 40), unit: 'm' };
};
