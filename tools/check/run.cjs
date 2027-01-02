// Map-wide checks on the built game (run `npm run build` first, then `npm run check`).
// Starts a preview server, loads the main drive (MAIN_COURSE, the one Start
// your journey opens) with ?debug in headless Chromium, and runs each check
// script against the live road plan. COURSE=trial runs the small trial map.
// Exits non-zero if any check fails, so it can gate a build.
const { spawn } = require('node:child_process');
const path = require('node:path');
const { chromium } = require('playwright');

const PORT = +(process.env.PORT || 4179);
const fs = require('node:fs');
const ROOT = path.join(__dirname, '..', '..');
// The course players drive (src/courses/main-course.ts). Checks run on it
// unless COURSE names another; a retired course id is refused.
const MAIN_COURSE = fs.readFileSync(path.join(ROOT, 'src/courses/main-course.ts'), 'utf8').match(/MAIN_COURSE = '(\w+)'/)[1];
const RETIRED = ['pasirris'];
const course = process.env.COURSE || MAIN_COURSE;
if (RETIRED.includes(course)) {
  console.log(`FAIL  COURSE=${course} is retired: its saves open on ${MAIN_COURSE}, the course players drive. Run without COURSE, or COURSE=${MAIN_COURSE}.`);
  process.exit(1);
}
/**
 * One course (the user's rule, 26 Nov): what Start your journey and the
 * home garage open, the menu's Singapore drive and the course these checks
 * run on by default are one and the same. Read from the sources and the
 * built page, so a change to one alone fails here.
 */
function oneCourse() {
  const bad = [];
  const menu = (html) => [...html.matchAll(/data-course="(\w+)"><b>([^<]*)</g)].map((m) => [m[1], m[2]]);
  for (const [where, file] of [['menu (index.html)', 'index.html'], ['menu as built (dist/index.html)', 'dist/index.html']]) {
    const f = path.join(ROOT, file);
    if (!fs.existsSync(f)) { bad.push(`${where}: missing`); continue; }
    const sg = menu(fs.readFileSync(f, 'utf8')).find(([, name]) => /Pasir Ris/.test(name));
    if (!sg || sg[0] !== MAIN_COURSE) bad.push(`${where}: Pasir Ris & Tampines opens ${sg?.[0]}, not ${MAIN_COURSE}`);
    for (const [id] of menu(fs.readFileSync(f, 'utf8'))) if (RETIRED.includes(id)) bad.push(`${where}: offers retired ${id}`);
  }
  const garage = fs.readFileSync(path.join(ROOT, 'src/garage.ts'), 'utf8');
  for (const m of garage.matchAll(/id: '([\w-]+)', name: '[^']*', courses: \[([^\]]*)\]/g)) {
    const first = m[2].split(',')[0].trim();
    if (first && first !== 'MAIN_COURSE' && first !== `'${MAIN_COURSE}'`) bad.push(`garage ${m[1]}: a journey from it opens ${first}, not ${MAIN_COURSE}`);
  }
  const save = fs.readFileSync(path.join(ROOT, 'src/save.ts'), 'utf8');
  for (const id of RETIRED) if (!new RegExp(`${id}: '${MAIN_COURSE}'`).test(save)) bad.push(`save.ts: saves on retired ${id} do not move to ${MAIN_COURSE}`);
  return bad;
}
const DEPS = { 'fuel.js': ['bot.js'], 'edges.js': ['finish.js'], 'crossings.js': ['finish.js'], 'paths.js': ['finish.js'], 'verge.js': ['finish.js'], 'marks.js': ['finish.js', 'edges.js'], 'drive.js': ['seams.js'], 'ride.js': ['seams.js'], 'lanes.js': ['seams.js'], 'gores.js': ['seams.js', 'finish.js'], 'routes.js': ['bot.js'], 'walk.js': ['bot.js'], 'outline.js': ['finish.js'], 'watertight.js': ['finish.js'], 'retired.js': ['retired-points.js'], 'smooth.js': ['seams.js', 'finish.js', 'outline.js'] };
const CHECKS = [
  // [name, file, function, limit on the worst sample (m), known spots]
  // A check with known spots passes while it finds no more than that many:
  // a ratchet, lowered as they are fixed, until it reaches 0. Known spots
  // given as { course: n } hold for that course only (0 on the others).
  // The performance budget (perf.js: the figures and where they come from).
  // First, on the page as a player has it: the other checks leave their
  // own indexes of the whole map in memory, and the browser's clean-up of
  // those lands inside a slice (31 ms alone, 61 ms after one finished-road
  // check, 102 ms after all of them, in a different kind of slice each time).
  ['The game starts within 25 s (user\'s hold, 23 Nov; back to 20 s)', 'perf.js', '__checkStart', 0],
  // Saving (save.ts): codes round-trip, a damaged code is refused, the autosave holds the car's spot.
  ['A save code gives back the same journey, and a damaged or cut-short code is refused', 'save.js', '__checkSaveCodes', 0],
  ['The autosave keeps the car\'s spot, and your place on other drives', 'save.js', '__checkAutosave', 0.5],
  // (A save from the retired old layout opened inside a block, reviewer 10 Dec: see retired.js.)
  ['A save, link or code from the retired old Pasir Ris layout puts the car on a road, clear of anything solid', 'retired.js', '__checkRetiredSaves', 0],
  ['No frame draws more than the budget, anywhere on the map', 'perf.js', '__checkDrawn', 0],
  ['No slice of map building holds a frame up for more than 100 ms', 'perf.js', '__checkSlices', 0],
  // (Plan "Build the map in the background", step 2: tiles built in a worker.)
  ['The map\'s background worker builds every tile the same as the game itself does', 'worker.js', '__checkWorkerTiles', 0],
  ['Ground never rises above a road', 'ground.js', '__checkGround', 0],
  ['No pier stands on a road', 'piers.js', '__checkPiers', 0],
  ['At least 4.8 m headroom under every footbridge', 'footbridges.js', '__checkFootHeadroom', 0],
  ['No footbridge pier or stair stands on a road', 'footbridges.js', '__checkFootSupports', 0],
  ['At least 4.8 m headroom under every road above', 'headroom.js', '__checkHeadroom', 0],
  ['A flyover stays up along its whole length', 'dips.js', '__checkDips', 0],
  ['No two roads cross at the same height', 'headroom.js', '__checkCrossings', 0],
  ['No building stands up through a raised road', 'buildings.js', '__checkBuildingsUnderRoads', 0],
  ['No building wall or column stands on a road', 'buildings.js', '__checkBuildingsOnRoads', 0],
  ['Every piece of road surface faces up', 'facing.js', '__checkFacing', 0],
  ['Ground never shows through a junction', 'junctions.js', '__checkJunctionGround', 0],
  // (Known: seven real junctions where five or six roads meet at one point
  // in the map data; the ratchet is there to catch new ones.)
  ['No junction offers more than four ways to go', 'arms.js', '__checkArms', 0, { whole: 4 }],
  ['No two junctions overlap', 'junctions.js', '__checkJunctionOverlap', 0],
  ['No kerb across a road', 'junctions.js', '__checkKerbAcross', 0],
  ['Junctions stay on their roads', 'junctions.js', '__checkJunctionSpill', 0],
  ['No junction is paved more than 5.5 m from its roads, anywhere inside it', 'junctions.js', '__checkJunctionReach', 0, { whole: 16 }],
  ['Crossings lie on their own road', 'crossings.js', '__checkCrossings', 0],
  ['No traffic light on a road or in a junction', 'crossings.js', '__checkLightPoles', 0],
  ['A junction\'s yellow box lies on its paving', 'crossings.js', '__checkYellowBoxes', 0],
  ['A footpath lies on the grass, never under it or folded over itself', 'paths.js', '__checkPaths', 0],
  ['No gap in any road (seams, wedges)', 'seams.js', '__checkSeams', 0, { whole: 6 }],
  ['No step where road pieces meet', 'seams.js', '__checkSteps', 0],
  ['No stray kerb or road marking inside a junction', 'stray.js', '__checkStray', 0],
  ['A through road\'s lines carry on across its junctions', 'through.js', '__checkThroughLines', 0],
  ['A through road\'s lines meet the road\'s own at the junction\'s edge', 'through.js', '__checkThroughJoins', 0],
  ['A through road\'s edge runs on smoothly where nothing joins it', 'through.js', '__checkThroughEdges', 0],
  ['Every road joining a through road has its give-way line', 'through.js', '__checkGiveWays', 0],
  ['The car rides on the road you see', 'ride.js', '__checkRide', 0],
  // Drivable from a standstill: 60% of what the car can do (src/limits.ts).
  ['No lip the car can\'t climb', 'drive.js', '__checkLips', 0, { whole: 5 }],
  ['No slope the car can\'t climb', 'drive.js', '__checkGrades', 0, {}],
  ['No side tilt that could tip the car', 'drive.js', '__checkTilt', 0],
  ['The drive bot gets through the hard spots', 'routes.js', '__checkRoutes', 0],
  ['The drive bot gets round the map on random trips, never stuck or tipped over', 'walk.js', '__checkWalk', 0],
  // (5 left, of 838 before kerbs and lines stopped at other roads: three
  // TPE / Halus Link spots where expressway pieces lie side by side, for the
  // merge rebuild, and one on Tampines Road.)
  ['No kerb or road line across a lane', 'lanes.js', '__checkLanes', 0],
  ['No bite out of a road\'s edge', 'lanes.js', '__checkEdges', 0],
  ['Widths change no faster than 1 m per 20 m (50 m on expressways), through junctions too', 'lanes.js', '__checkWidths', 0],
  // (79: corners OSM itself draws as a jog, nearly all on service lanes.)
  ['No road jogs sideways (sharp turn and straight back)', 'kinks.js', '__checkKinks', 0, { whole: 11, trial: 1 }],
  ['No gap where two roads split or join', 'gores.js', '__checkGores', 0],
  // (120: 69 sides of ground splits still drawn from one point, 51 paved junctions whose outline kinks.)
  ['Where a road splits or two join, its outside edges carry on', 'splits.js', '__checkSplitEdges', 0, { whole: 4 }],
  // The finished road (finish.js): what is drawn, followed along the whole of
  // every road, whatever rule drew it. (Known: counted on the map as it
  // stood when these checks were written.)
  ['A road\'s outside edge never jumps sideways, along its whole length', 'finish.js', '__checkEdgeRuns', 0, { whole: 13 }],
  // (201 to 213, the user's call on 16 Nov: thin medians on today's map
  // now end in a rounded point and are counted in more pieces, their total
  // length down from 444 m to 400 m.)
  ['No thin sliver of ground between roads side by side', 'finish.js', '__checkSlivers', 0, { whole: 16, trial: 1 }],
  ['The road is one sheet: no piece lying over another at a different height', 'finish.js', '__checkOneSheet', 0, { whole: 30, trial: 7 }],
  ['Nothing upright stands on a surface you can drive on', 'finish.js', '__checkUprights', 0, {}],
  ['Splits beside a flyover where the builder\'s rules are switched off', 'finish.js', '__checkSwitchedOff', 0, { whole: 9, trial: 1 }],
  // The sides of raised roads (edges.js): a parapet wherever the road's edge
  // drops away, and walls that end by coming down to the ground, not as a
  // square stub. (Known: counted on today's map when these were written.)
  ['A raised road\'s edge never drops away with no parapet', 'edges.js', '__checkOpenEdges', 0, { whole: 5, trial: 1 }],
  // (Stage 3 holds, the user's tap 20 Dec 00:31 UTC "Drove it, merge with
  // holds": stubs whole 39 / trial 6; nose 300's Faces 36 and Along 21
  // (-2676.9,-2346.2, today's island grass kink); trial wall past kerb 1
  // (1768.24,2113.37, hidden under a nose kerb tip), joins 19, flat lawn 16;
  // wall tops 2064 / 290; lawn strips 5157. May only go down.)
  ['A wall beside a road never ends as a square stub on the verge', 'edges.js', '__checkWallEnds', 0, { whole: 39, trial: 6 }],
  // (Stage 3: PIE 2258 -1746.1,3532.2 and PIE 2609 -1335.8,3559.6, a grass
  // bank turned grey wall, the user's "walls at all 11" choice, 17 Dec.)
  ['The ground beside a raised road keeps its bank: the road never cuts it away', 'edges.js', '__checkBanks', 0, { whole: 2 }],
  // (Roads as one line: where the map marks a road as carrying straight on
  // past a side road, nothing of the joint may show. No marks, nothing to test.)
  ['A road is one strip past a side road: no cut, step, turn or break in its kerb and lines', 'finish.js', '__checkOneStrip', 0],
  // (Kerbs and markings as one line, as the road is: read off the drawn
  // meshes. Redrawn maps only: today's map keeps its old lines until the
  // redrawn map replaces it.)
  ['An edge line never jumps sideways or breaks off and starts again', 'marks.js', '__checkEdgeBreaks', 0],
  // (Held at 1 on the whole map, the user's tap 3 Dec 19:02 UTC: the
  // one-piece TPE nose's low paving at its wall's foot, 1344.7,580.5, reads
  // 0.77 m from the lower road's line; the line is right beside the kerb.)
  ['Every kerb has its edge line beside it, but at a mouth, crossing or gore', 'marks.js', '__checkKerbLines', 0],
  ['Every marking lies on the surface drawn under it, never more than 1 cm under it', 'marks.js', '__checkMarkDepth', 0, { whole: 1 }],
  // (A count that may only go down: 233 when it was written, the live build 262. The user's call, 2026-11-16: fixed in the next round.)
  ['Every marking lies on the surface drawn under it, never more than 4 cm up off it', 'marks.js', '__checkMarkFloat', 0, { whole: 233, trial: 31 }],
  ['Every island ends in a small rounded point: no square end, no spike, no crossing kerbs, no wall standing at its point', 'marks.js', '__checkNoses', 0],
  ['Every island\'s corner is rounded: no corner of its kerb turns more than 45 deg at one point (rule S1)', 'marks.js', '__checkSquareCorners', 0, { whole: 193 }],
  ['Every island narrows smoothly to its point: no corner of its outline turns more than 4 deg within 10 m of it', 'marks.js', '__checkNoseCorners', 0],
  // (The nose fix, 27 Nov, plan "Lawn beside ramps and noses": the user's spots at the Tampines Viaduct ramp's nose, 1777,1426, and the TPE's.)
  // (Held at these counts, the user's tap 28 Nov on PR 90: the ramp nose's kerb faces, up to 0.42 m at 1776.6,1423.8, and its 2.8 cm lawn step at 1778.43,1429.89, wait for the next change; the rest were there before.)
  ['Within 6 m of a nose, no kerb face stands taller than a kerb (0.25 m): a bigger drop is a wall', 'noses.js', '__checkNoseKerbFaces', 0, { whole: 17581, trial: 565 }],
  ['Within 6 m of a nose, no crease or step over 2 cm across the island\'s kerb or lawn', 'noses.js', '__checkNoseSteps', 0, { whole: 2, trial: 1 }],
  // (The nose as one piece, the user's ask 3 Dec, tried on the TPE's nose by
  // the slip road, their six pins: onenose.js. Zero tolerance, and each
  // fails on main.)
  ['The TPE nose by the slip road: no crease over 2 cm across a kerb top', 'onenose.js', '__checkONCrease', 0],
  ['The TPE nose by the slip road: no grass under 0.5 m across, none over 2 cm under its kerb', 'onenose.js', '__checkONLawn', 0],
  ['The TPE nose by the slip road: every wall and face grows from nothing, never 5 cm taller than 0.25 m before', 'onenose.js', '__checkONFaces', 0],
  ['The TPE nose by the slip road: no kerb top tilts more than 1 in 20', 'onenose.js', '__checkONTilt', 0],
  ['The TPE nose by the slip road: its yellow line runs all round it on the road, unbroken', 'onenose.js', '__checkONLine', 0],
  ['The TPE nose by the slip road: no step or kink along it over 1 cm, at its seams or anywhere', 'onenose.js', '__checkONAlong', 0],
  ['The TPE nose by the slip road: no hole in the paving between the roads', 'onenose.js', '__checkONHoles', 0],
  // (The same seven at every one-piece nose, each in its own frame, the
  // user's tap 6 Dec: held at the counts of branch nose-all fd32e62, ratchet
  // down only. Most stand at a few noses: Tilt across up to 0.067 at nose
  // 489, -1910.2,1757.0; Line at noses 2, 149, 304, 354, 360; Faces and
  // Holes one or two a nose where a wall or face meets the old pieces.)
  ['Every one-piece nose: no crease over 2 cm across a kerb top', 'onenose.js', '__checkONAllCrease', 0],
  ['Every one-piece nose: no grass under 0.5 m across but in a patch\'s round start, none over 2 cm under its kerb', 'onenose.js', '__checkONAllLawn', 0, { whole: 1 }],
  ['Every one-piece nose: every wall and face grows from nothing, never 5 cm taller than the slice before', 'onenose.js', '__checkONAllFaces', 0, { whole: 36 }],
  ['Every one-piece nose: no kerb top tilts more than 1 in 20 across, nor along steeper than its roads by 1 in 50', 'onenose.js', '__checkONAllTilt', 0, { whole: 13 }],
  ['Every one-piece nose: its yellow line runs all round it on the road, unbroken', 'onenose.js', '__checkONAllLine', 0, { whole: 10, trial: 1 }],
  ['Every one-piece nose: no step or kink along it over 1 cm, at its seams or anywhere', 'onenose.js', '__checkONAllAlong', 0, { whole: 21 }],
  ['Every one-piece nose: no hole in the paving between the roads', 'onenose.js', '__checkONAllHoles', 0, { whole: 32 }],
  // (The user's rules 1 and 2 at every point, 18 Nov.)
  ['Two roads at different heights never fold into one point: at every point, the paving either side within 0.3 m of one height', 'marks.js', '__checkTipSteps', 0],
  ['A kerb runs wherever an edge line has ground beyond it', 'marks.js', '__checkKerbBeside', 0],
  // (The road's outline as drawn, outline.js: the rules from feedback 8.)
  ['No uncovered gap inside the road: no crack between pieces of its surface', 'outline.js', '__checkGaps', 0],
  ['Every kerb runs on unbroken, its whole width showing: no step, gap or fragment over 2 cm', 'outline.js', '__checkKerbLoops', 0, { whole: 1 }],
  ['No wall or parapet stands more than 2 cm out past the kerb beside it', 'outline.js', '__checkUprightsInKerb', 0, { trial: 1 }],
  // (The user's rule, 18 Nov: a bridge's parapets begin where the ground drops.)
  ['A parapet stands only where the ground beside it falls away: none on an island or verge level with the road', 'outline.js', '__checkParapetDrop', 0],
  // (A count that may only go down: 23 when it was written, most where two roads at different heights fold into one nose. The user's call, 2026-11-17: fixed in the next round with the floating lines.)
  // (The user's slip-road rules S3-S5, 19 Nov, read off the finished
  // meshes: no edge of a road, kerb or island's lawn over a fall without a
  // face down to what lies below, and no ground standing over a kerb or a
  // wall's top. Counts that may only go down, the user's calls on 20 Nov:
  // today's map, built the old way, at what it has (05:29 UTC); the
  // redrawn maps' few left (roads overlapping a lower one at a ramp's
  // edge, a lane's end by the Tampines Hub garage, the trial map's cut end
  // of a viaduct) held at a count too, for the next changes to fix (08:44).
  // An island with both kerbs at one level built as main builds it, two
  // halves of lawn meeting in its middle, their hidden gaps over a fall
  // held at main's count too, the user's call on 21 Nov (23:06 UTC), for
  // the next change, one sheet of lawn kerb to kerb, to fix. Held again at
  // 263 and 29, more islands on main's lawn, the user's call on 22 Nov
  // (09:22 UTC).)
  ['Every top edge over a fall has a face down to what lies below: no slit, no square wall end, no floating lawn', 'watertight.js', '__checkWatertight', 0, { whole: 44, trial: 13 }],
  ['Nothing is seen through under a road\'s or a kerb\'s edge: no slit to the ground under a small step (rule S4)', 'watertight.js', '__checkSeeThrough', 0, { whole: 242 }],
  ['The ground never stands over a kerb, a road\'s edge or a wall\'s top beside it', 'watertight.js', '__checkGroundOverTops', 0, { whole: 1 }],
  // (The user's flicker pin, 1367.2,601.1, 3 Dec: two surfaces in one place
  // fight in the depth test. Held at main's counts on the user's tap
  // (02:21 UTC, 4 Dec: "Hold today's counts, fix down"), to go down only.)
  ['No two different surfaces lie in the same place (no flicker)', 'overlap.js', '__checkOverlap', 0, { whole: 1470, trial: 141 }],
  // (The whole map's held at 31, the user's call on 24 Nov (00:27 UTC):
  // ten more with the one-sheet lawn, 0.1 to 2.4 cm low; may only go down.
  // 32 on the user's tap, 5 Dec 15:23 UTC: the one-piece noses' kerbs ease
  // onto old kerbs that stand 1.8 cm over their road, 0.2 to 0.5 cm under
  // the mark, e.g. 1857.9,1867.2.)
  // (Trial held at 10, the user's tap 6 Dec: main already reads 8 there; the
  // one-piece noses add 1857.9,1867.2, held on the whole map too, and a
  // 0.3 cm step where nose 2's kerb meets the old one at 1812.9,2042.5.)
  ['An island is never lower than the road beside it: every kerb 3 cm over the road, the island level with its top', 'outline.js', '__checkIslandTops', 0, { whole: 32, trial: 10 }],
  // (The reviewer's and feedback thread's rule, 20 Nov. The user held today's
  // dips and holes, and the top-edge count's six small lips in those holes,
  // at a count that may only go down (21 Nov), for a follow-up to fix. Its
  // holes at main's count once its lawn is main's again (23:06 UTC), 762
  // with more islands on main's lawn (22 Nov, 09:22 UTC).)
  // (The trial map's held at 15, the user's call on 23 Nov (08:21 UTC): the one-sheet lawn eases gently down to a footpath crossing an island, where main stepped down to it; a follow-up builds the step.)
  // (The whole map's held at 336, the user's call on 24 Nov (00:27 UTC):
  // most the same easing to footpaths as the trial map's, 14 where the
  // lawn slopes from both kerbs down to the ground at an island's open
  // end; the follow-up's level lawn fixes both. May only go down.) At
  // 338 by the user's call on 24 Nov (21:54 UTC), with the shared median's
  // level lawn: two places 1.5 and 0.8 cm past the tolerance.
  // (Lowered with the one-sheet lawn, 24 Nov: the top-edge, hole and
  // lawn-in-kerbs counts to what it has, 53/15, 229/6 and 5/0; the
  // top-edge and fold counts to 50/14 and 538/70 with the shared median's.)
  ['An island with both kerbs at one level is one flat lawn kerb to kerb: no fold, crease, trench, spike or step', 'outline.js', '__checkLevelIslands', 0, { whole: 338, trial: 16 }],
  ['An island with both kerbs at one level has no hole in its lawn', 'outline.js', '__checkLevelIslandHoles', 0, { whole: 229, trial: 6 }],
  // (The reviewer's rule, 21 Nov. The user held its places at today's count,
  // 21 Nov, 11 of the whole map's 12 on main before it; may only go down.)
  // (The user's pick, 22 Nov: each island's lawn one sheet. Zero, on every map.)
  ['An island\'s lawn is one sheet: it meets the next tile\'s lawn at the tile\'s border, at the same height', 'outline.js', '__checkLawnSeams', 0],
  // (Held at the one-sheet lawn's count, the user's call on 23 Nov (23:56
  // UTC): steep ground beside ramps, kerb-height drops where kerbs end at
  // paths, high islands between ramps, none seen at eye level; main's own
  // lawn has 56 and 696 by this check. May only go down; follow-ups fix.)
  ['An island\'s lawn has no fold: no crease over 30 degrees between neighbouring pieces, none steeper than 40 degrees', 'outline.js', '__checkLawnFolds', 0, { whole: 535, trial: 71 }],
  ['An island\'s grass stays inside its kerbs: no lawn more than 5 cm out over a road', 'outline.js', '__checkLawnInIsland', 0, { whole: 5 }],
  // Smoothness (smooth.js, the limits the user agreed 29 Nov; reviewer
  // passed feb37e4). Held at the counts measured 13 Dec on main 1eaba1d
  // (plan "Smooth interchanges"): they may only go down.
  ['Slopes within the limit (expressways 4%, slip roads 5% or 8% cramped, other roads 8%)', 'smooth.js', '__checkSlopes', 0, { whole: 918, trial: 308 }],
  ['Slope changes no faster than 1% per 10 m on expressways, 2% on slip roads, 3% on other roads', 'smooth.js', '__checkSlopeChanges', 0, { whole: 1007, trial: 336 }],
  ['Where a road carries on into its next piece, one height (2 cm) and one slope (1%)', 'smooth.js', '__checkJoinSlopes', 0, { whole: 111, trial: 19 }],
  ['Road drawn all along every road (no step or hole too big to read)', 'smooth.js', '__checkLostSurface', 0, { whole: 3 }],
  ['Where a slip road merges or splits, its edge and the other road\'s at one height (2 cm) and one slope (1%)', 'smooth.js', '__checkTaperJoins', 0, { whole: 68, trial: 23 }],
  ['Kerbs and edge lines: no corner sharper than 10 degrees within 1 m (turns rounded)', 'smooth.js', '__checkKerbCorners', 0, { whole: 3221, trial: 253 }],
  ['Wall tops: no step over 2 cm, growing no faster than 1 in 10, zero at the ends, none under 0.25 m', 'smooth.js', '__checkWallTops', 0, { whole: 2064, trial: 290 }],
  ['Lawn: no strip narrower than 0.3 m, no piece shorter than 1 m', 'smooth.js', '__checkLawnStrips', 0, { whole: 5157, trial: 352 }],
  // (Last: these move the car.)
  // Fuel (fuel.ts): never stranded, and every station can be filled up at.
  ['Every petrol station is a place: a paved, solid forecourt a road runs onto and its lanes end on, clear of public roads, and the pump works only on it', 'fuel.js', '__checkStations', 0],
  ['With an empty tank the car still climbs the steepest slip road, at a crawl', 'fuel.js', '__checkFuelCrawl', 0],
  // Garages (garage.ts).
  ['Every garage bay lies wholly on a road, clear overhead and paved on its approach, and a car in it is offered the garage', 'garage.js', '__checkGarageBay', 0],
  // (Added last, so that every check above keeps its shard.)
  ['The grass eased up to a kerbless road edge never folds over itself', 'verge.js', '__checkVergeFolds', 0],
];

(async () => {
  // (Only on a free port: with a server left over on it from an earlier run,
  // this one's could not start, and the checks ran on that server's build,
  // not this one, and passed or failed for it (27 Nov: hours of results on
  // a stale build). And its own server stopped with it, all of it: npx's
  // child, vite, outlived a kill of npx alone.)
  const busy = await new Promise((r) => {
    const t = require('node:net').createServer().once('error', () => r(true)).once('listening', () => t.close(() => r(false))).listen(PORT);
  });
  if (busy) {
    console.log(`Port ${PORT} is in use (a server left over from an earlier run?): stop it, or run on another with PORT=.`);
    process.exit(2);
  }
  // (DIST=dir serves that build instead of dist: a trial build beside main's.)
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', ...(process.env.DIST ? ['--outDir', process.env.DIST] : [])], { stdio: 'ignore', detached: true });
  // (Stopped part way, by Ctrl-C or a kill, its server stops too: in a group
  // of its own, it no longer went with the runner's.)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.once(sig, () => {
      try {
        process.kill(-server.pid);
      } catch {}
      process.exit(130);
    });
  let failed = false;
  // (Before anything loads: the one-course rule, from the files themselves.)
  const off = oneCourse();
  if (off.length) failed = true;
  console.log(`${off.length ? 'FAIL' : 'PASS'}  One course: Start your journey, the home garage, the menu's Singapore drive and these checks all use ${MAIN_COURSE}: ${off.length} off`);
  for (const o of off) console.log('      ', o);
  if (course !== MAIN_COURSE) console.log(`NOTE  Running on ${course}, not ${MAIN_COURSE} (the course players drive).`);
  try {
    // (Until the server answers, up to a minute: npx can take longer to
    // start it than the 2.5 s waited before, and the first page load then
    // failed, ERR_CONNECTION_REFUSED, 14 Dec.)
    for (let t = Date.now(); ; ) {
      const up = await new Promise((r) => require('node:http').get(`http://localhost:${PORT}/`, (res) => (res.resume(), r(true))).on('error', () => r(false)));
      if (up) break;
      if (Date.now() - t > 60000) throw new Error(`the server on port ${PORT} never answered`);
      await new Promise((r) => setTimeout(r, 250));
    }
    // (Room for the whole map's lawn: each check reads every tile's meshes, and at the default heap the page ran out at the island checks.)
    // (2D canvases drawn in software, as they are on a phone's own CPU
    // anyway at this size: drawn by the test machine's software GPU, the
    // map picture (minimap.ts, 3600 px across) held the page up some 27 s
    // in the compositor at the start, main's build and the background
    // worker's alike, and the start time measured that. Found 7 Dec.)
    const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-accelerated-2d-canvas', '--js-flags=--max-old-space-size=8192'] });
    let b = await launch();
    // (A page of its own, in a context of its own: closing the context ends
    // the renderer and frees all its memory, which a reload did not. And a
    // browser afresh if the crash took the browser down with it, as the
    // whole map's fold check did on 24 Nov.)
    const open = async () => {
      if (!b.isConnected()) b = await launch();
      const q = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
      q.on('pageerror', (e) => console.log('page error:', e.message));
      return q;
    };
    // (TILES="i,j;i,j" runs the map-wide checks on those 200 m tiles only:
    // the nose bench gives the tiles about its cases, and its far roads,
    // kept whole for their shape, are left to the full-map checks.)
    const tiles = process.env.TILES ? process.env.TILES.split(';') : null;
    const limitTiles = (q) =>
      tiles &&
      q.evaluate((keep) => {
        const d = globalThis.__osm, all = d.farTiles, set = new Set(keep);
        d.farTiles = () => all().filter((k) => set.has(k));
      }, tiles);
    // (Load the game and wait until the car can drive: with the map built in
    // the background, the game is up before the ground round the car has
    // come, and the car is held until it has. A fresh page waits the same:
    // on 18 Dec a fresh page that started its check while the ground round
    // the car was still being built ran out of memory, at the check after
    // a crash, where the same check alone passed: kerb 1 of 476094 alone,
    // a crash in shard 0/9 of the whole map; main's build the same.)
    const ready = async (q) => {
      await q.goto(`http://localhost:${PORT}/?course=${course}&debug`);
      await q.waitForFunction(() => window.game && globalThis.__osm, null, { timeout: 240000 });
      await q.waitForFunction(
        () => {
          const g = window.game, c = g.car.body.translation();
          return !g.course.solidAt || [[0, 0], [15, 0], [-15, 0], [0, 15], [0, -15]].every(([dx, dz]) => g.course.solidAt(c.x + dx, c.z + dz));
        },
        null,
        { timeout: 240000, polling: 100 },
      );
      await limitTiles(q);
    };
    let p = await open();
    const t0 = Date.now();
    await ready(p);
    // (How long the game took to start, for the performance budget.)
    await p.evaluate((ms) => (window.__startMs = ms), Date.now() - t0);
    const loaded = new Set();
    // (ONLY=regex runs just the matching checks.)
    const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
    // (SHARD=i/n runs every n-th of the matching checks, from the i-th, so
    // n runners on n ports share one list: the nose bench runs three.)
    const [shard, shards] = (process.env.SHARD || '0/1').split('/').map(Number);
    let nth = -1;
    // (The checks of the game as it is played run with the map's background
    // worker, as the game does. The rest read every tile as built in the
    // page, off-scene, whatever built the tiles on show, so the worker is
    // let go first: in the test browser page and worker share one 4 GB of
    // JavaScript memory, and those checks' indices of the whole map with the
    // worker's copy of the course beside them ran out, 8 Dec (V8 out of
    // memory at 3.1 GB, the see-through check). That the worker builds
    // every tile as the page does is a check of its own (worker.js).)
    const WITH_WORKER = new Set(['perf.js', 'save.js', 'worker.js', 'ride.js', 'drive.js', 'routes.js', 'walk.js', 'fuel.js', 'garage.js', 'retired.js']);
    let workerOn = true;
    // (Checks that passed only on their second go, listed at the end: a
    // branch that needs a retry where main didn't is a new memory fault.)
    const retried = [];
    const FRESH = new Set(['__checkWatertight', '__checkIslandTops', '__checkLevelIslands', '__checkLevelIslandHoles', '__checkLawnSeams', '__checkLawnFolds', '__checkLawnInIsland']);
    for (const [name, file, fn, limit, knownAt = 0] of CHECKS) {
      const known = typeof knownAt === 'number' ? knownAt : knownAt[course] ?? 0;
      if (only && !only.test(name)) continue;
      if (++nth % shards !== shard) continue;
      // (The island and lawn checks on a fresh page: every check before them
      // leaves its own index of the whole map in memory, and with the
      // whole map's lawn one sheet the page ran out at the first of them.
      // The top-edge check reads every lawn too, and the page ran out there
      // on 23 Nov, so it starts a fresh page as well. On 24 Nov the page ran
      // out at the flat-island check after the top-edge one, so each of the
      // lawn checks now gets a fresh page of its own.)
      const fresh = async () => {
        await p.context().close().catch(() => {});
        p = await open();
        await ready(p);
        loaded.clear();
        workerOn = true;
      };
      if ((FRESH.has(fn) && loaded.size) || (WITH_WORKER.has(file) && !workerOn)) await fresh();
      if (!WITH_WORKER.has(file) && workerOn) {
        await p.evaluate(() => globalThis.__osm.dropWorker?.());
        workerOn = false;
      }
      // (drive.js uses seams.js's road index; routes.js and walk.js drive with bot.js.)
      for (const f of [...(DEPS[file] ?? []), file]) {
        if (!loaded.has(f)) await p.addScriptTag({ path: path.join(__dirname, f) });
        loaded.add(f);
      }
      // (A page that runs out of memory gets one more go at its check, on a
      // fresh page with nothing else loaded, as the check run alone has: the
      // whole map's heavy checks ran out of memory part way through a shard,
      // never alone (18 Dec, main's build too). Said on its line. A second
      // crash fails the check, and the run goes on on a fresh page, so one
      // crash doesn't hide every check after it.)
      let r, crashed = '';
      const tc = Date.now();
      for (let go = 0; go < 2 && !r; go++) {
        try {
          // (LIST=1 asks each check for every spot it finds, not only its worst:
          // only a check whose first argument is that switch, `all`.)
          r = await p.evaluate(([fn, all]) => {
            const f = window[fn];
            return all && /^\s*(async\s*)?\(\s*all\b/.test(String(f)) ? f(true) : f();
          }, [fn, !!process.env.LIST]);
          // (A check that answers nothing fails, as a check that throws.)
          if (!r) throw new Error('the check returned nothing');
        } catch (e) {
          const msg = String(e.message).split('\n')[0];
          // (A page that ran out of memory, or a check's own error: said
          // apart, so a fault in a check is not read as memory.)
          const why = /Target crashed|Page closed|Target closed|has been closed/i.test(msg) ? `its page crashed (${msg})` : `it threw (${msg})`;
          await fresh();
          r = undefined;
          if (go > 0) {
            crashed = why;
            break;
          }
          crashed = why;
          if (!WITH_WORKER.has(file)) {
            await p.evaluate(() => globalThis.__osm.dropWorker?.());
            workerOn = false;
          }
          for (const f of [...(DEPS[file] ?? []), file]) {
            await p.addScriptTag({ path: path.join(__dirname, f) });
            loaded.add(f);
          }
        }
      }
      if (!r) {
        failed = true;
        console.log(`FAIL  ${name}: ${crashed}, and again on a fresh page`);
        continue;
      }
      if (crashed) {
        retried.push(name);
        r.note = `${r.note ? r.note + '; ' : ''}${crashed}: run again on a fresh page`;
      }
      const worst = r.worst[0]?.over ?? 0;
      // (A check that reads nothing on the course players drive is blind, and
      // fails: the reviewer's guard, 7 Dec. On the old layout the kerb-line
      // check, and every other check of the redrawn roads, returned 0 of 0
      // and passed, so the user's own drive was never checked by them.
      // Not with TILES, which leaves a check only part of the map.)
      const blind = course === MAIN_COURSE && !tiles && !(r.samples > 0);
      const ok = !blind && (known > 0 ? r.bad <= known : worst <= limit && (limit > 0 || r.bad === 0));
      if (!ok) failed = true;
      const tail = (blind ? 'BLIND: it read nothing on the course players drive ' : '') + (known > 0 ? `(known: ${known}, may not grow)` : `(limit ${limit})`);
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${r.bad} of ${r.samples} samples off, worst ${worst} ${r.unit ?? 'm'} ${tail}${r.note ? ` [${r.note}]` : ''}${process.env.LIST ? ` {${Math.round((Date.now() - tc) / 1000)} s}` : ''}`);
      if (!ok || known > 0) for (const w of r.worst.slice(0, process.env.ALL ? Infinity : ok ? 3 : 12)) console.log('      ', JSON.stringify(w));
    }
    console.log(`NOTE  Retried on a fresh page: ${retried.length}${retried.length ? ` (${retried.join('; ')})` : ''}`);
    await b.close();
  } finally {
    try {
      process.kill(-server.pid);
    } catch {
      server.kill();
    }
  }
  process.exit(failed ? 1 : 0);
})();
