// In-page check (run with ?debug): a save, spot, restore code or link from a
// retired drive (the old Pasir Ris & Tampines layout, course 'pasirris')
// puts the car on a road of the drive that replaced it, clear of anything
// solid. The reviewer found an old save at 3498, -2009.7, on a service lane
// that ran under a block's void deck, opening INSIDE that block on the
// redrawn map, where the lane is gone and the block closed (10 Dec 2026).
//
// Every point of retired-points.js (sampled along the old roads, each with
// the height a save there carried) goes through landRetired, as the game
// does when it opens such a spot. Then, tile by tile, with the world built
// round it: the spot lies well on a road's paving, there is ground under
// it, and nothing solid stands where the car's body goes.
window.__checkRetiredSaves = async () => {
  const g = window.game;
  const R = g.RAPIER;
  const pts = window.__retiredPoints;
  const bad = [];
  // (Only the drive that took the old layout's place, course 'whole' (RETIRED
  // in save.ts), stands on that ground; on any other these points mean nothing.)
  if (new URLSearchParams(location.search).get('course') !== 'whole') return { samples: 0, bad: 0, worst: [] };
  if (!g.save.landRetired || !g.course.onRoad) return { samples: 0, bad: 1, worst: [{ field: 'the game has no rule for retired spots', over: 1 }] };
  // Where each one lands (the rule the game itself uses).
  const lands = [];
  let moved = 0;
  for (const [x, z, y0] of pts) {
    const l = g.save.landRetired(g.course, x, z, 0, y0);
    if (!l) {
      bad.push({ x, z, field: 'nowhere to put the car', over: 1 });
      continue;
    }
    if (l.moved) moved++;
    const y = l.y !== undefined ? g.course.surfaceY(l.x, l.z, l.y) : g.course.heightAt(l.x, l.z);
    lands.push({ from: [x, z], x: l.x, z: l.z, y, yaw: l.yaw });
    if (!g.course.onRoad(l.x, l.z, l.y)) bad.push({ x, z, to: [+l.x.toFixed(1), +l.z.toFixed(1)], field: 'lands off the road', over: 1 });
  }
  // Tile by tile: build the world there, then look for anything solid.
  const CELL = 300;
  const cells = new Map();
  for (const l of lands) {
    const k = Math.floor(l.x / CELL) + ',' + Math.floor(l.z / CELL);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(l);
  }
  const body = new R.Cuboid(0.9, 0.6, 0.9);
  const rot = { x: 0, y: 0, z: 0, w: 1 };
  const flags = R.QueryFilterFlags.EXCLUDE_SENSORS;
  let unbuilt = 0;
  for (const list of cells.values()) {
    const c = list[0];
    g.course.prepareAt?.(c.x, c.z);
    g.car.placeAt({ x: c.x, y: c.y + 0.3, z: c.z }, c.yaw);
    // (Every tile the car's body could reach: a spot 0.4 m from a tile's
    // edge, -274.5, -600.4, met a collider of the tile beside it while that
    // one was still coming in.)
    const built = (x, z) => !g.course.solidAt || [[0, 0], [-2, -2], [2, -2], [-2, 2], [2, 2]].every(([dx, dz]) => g.course.solidAt(x + dx, z + dz));
    for (const l of list) {
      for (const t0 = performance.now(); !built(l.x, l.z) && performance.now() - t0 < 60000; ) await new Promise((r) => setTimeout(r, 50));
      if (!built(l.x, l.z)) unbuilt++;
    }
    // (One physics step: queries only meet what the world has taken in.)
    g.world.step();
    for (const l of list) {
      const where = { x: +l.from[0].toFixed(1), z: +l.from[1].toFixed(1), to: [+l.x.toFixed(1), +l.z.toFixed(1), +l.y.toFixed(1)] };
      // Ground under it, near the height the car is put at. (The game puts
      // the car at the land's height, and a road's bed lies up to 0.64 m
      // over it: at six such spots the car lifted onto the road and settled
      // there, still, 0.92 m over it, 10 Dec. Under the land, it drops.)
      const down = g.world.castRay(new R.Ray({ x: l.x, y: l.y + 3, z: l.z }, { x: 0, y: -1, z: 0 }), 6, true, flags, undefined, undefined, g.car.body);
      const top = down ? l.y + 3 - down.timeOfImpact : -Infinity;
      if (top < l.y - 0.5 || top > l.y + 0.8) {
        bad.push({ ...where, field: 'no ground at the height the car is put at', over: +Math.min(9, Math.abs(top - l.y)).toFixed(2) });
        continue;
      }
      // Nothing solid where the car's body goes: a 1.8 m square column from
      // 0.35 to 1.55 m over the road there (clear of kerbs and the road's
      // own fall, not of walls).
      let hit = null;
      g.world.intersectionsWithShape({ x: l.x, y: top + 0.95, z: l.z }, rot, body, (co) => {
        hit = co.shape.type;
        return false;
      }, flags, undefined, undefined, g.car.body);
      if (hit !== null) bad.push({ ...where, field: `something solid where the car goes (shape type ${hit})`, over: 1 });
    }
  }
  if (unbuilt) bad.push({ field: `${unbuilt} spots never built (looked at blind)`, over: 1 });
  return { samples: lands.length, bad: bad.length, worst: bad, moved, cells: cells.size };
};
