// The interchange bench's checks: the smoothness limits the user agreed on
// 29 Nov (tools/check/smooth.js: slopes, how quickly a slope changes, where
// a road's pieces meet, kerb and edge-line corners, wall tops, lawn strips), on ?course=interchanges, each spot given to
// the case it lies in. Report only for now: no case fails until the user
// has agreed the held counts (their rule: never set a limit or hold a
// count without their OK).
//   npm run build && node tools/interchanges/run.cjs [--out report.json] [--only __checkWallTops,...] [--course pasirris|whole]
// (--course: the same checks on the drive the user plays; every spot counts as 'outside'.)
// Also prints a fly link that opens the bench with every spot as a pin.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const arg = (n, d) => {
  const k = process.argv.indexOf(`--${n}`);
  return k < 0 ? d : process.argv[k + 1] ?? true;
};
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'));
const DIST = path.resolve(process.env.DIST || path.join(__dirname, '../../dist'));
const PORT = +(process.env.PORT || 4381);
const CHECKS = [
  ['Slopes within the limit (expressways 4%, slip roads 5% or 8% cramped, other roads 8%)', '__checkSlopes'],
  ['Slope changes no faster than 1% per 10 m on expressways, 2% on slip roads, 3% on other roads', '__checkSlopeChanges'],
  ['Where a road carries on into its next piece, one height (2 cm) and one slope (1%)', '__checkJoinSlopes'],
  ['Road drawn all along every road (no step or hole too big to read)', '__checkLostSurface'],
  ['Where a slip road merges or splits, its edge and the other road\'s at one height (2 cm) and one slope (1%)', '__checkTaperJoins'],
  ['Kerbs and edge lines: no corner sharper than 10 degrees within 1 m (turns rounded)', '__checkKerbCorners'],
  ['Wall tops: no step over 2 cm, growing no faster than 1 in 10, zero at the ends, none under 0.25 m', '__checkWallTops'],
  ['Lawn: no strip narrower than 0.3 m, no piece shorter than 1 m', '__checkLawnStrips'],
];
// How each check's number reads.
const show = (fn, s) =>
  fn === '__checkKerbCorners' ? `${s.what}, ${s.value} degrees`
  : fn === '__checkWallTops' ? `${s.what}, ${s.value}${s.what === 'grows too fast' ? ' per m' : ' m'}`
  : fn === '__checkLawnStrips' ? `${s.what}, ${s.value} m`
  : fn === '__checkLostSurface' ? `${s.road}, ${s.metres} m with no road`
  : fn === '__checkTaperJoins' ? `${s.road}, ${s.what === 'height' ? (s.value * 100).toFixed(1) + ' cm' : (s.value * 100).toFixed(1) + ' %'}`
  : `${s.road}, ${(s.value * 100).toFixed(1)}${fn === '__checkJoinSlopes' && s.what === 'height' ? ' cm' : ' %'}`;
const caseOf = (x, z) => arg('course', 'interchanges') !== 'interchanges' ? 'outside' : CASES.find((c) => Math.abs(x - c.x) <= c.r && Math.abs(z - c.z) <= c.r)?.id ?? 'outside';

(async () => {
  const t0 = Date.now();
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '-d', DIST], { stdio: 'ignore', detached: true });
  const report = { built: '', course: arg('course', 'interchanges'), checks: [] };
  try {
    await new Promise((r) => setTimeout(r, 1200));
    const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const p = await (await b.newContext({ viewport: { width: 640, height: 360 } })).newPage();
    p.setDefaultTimeout(1200000);
    p.on('pageerror', (e) => console.log('page error:', e.message));
    const COURSE = arg('course', 'interchanges');
    await p.goto(`http://localhost:${PORT}/?course=${COURSE}&debug${arg("params", "") ? "&" + arg("params", "") : ""}`);
    await p.waitForFunction(() => window.game && globalThis.__osm, null, { timeout: 300000 });
    // (The bench's boxes, so a road running off them is not counted as missing.)
    if (COURSE === 'interchanges') await p.evaluate((B) => (window.__benchBoxes = B), CASES.map((c) => ({ x: c.x, z: c.z, r: c.r })));
    for (const f of ['seams.js', 'finish.js', 'outline.js', 'smooth.js']) await p.addScriptTag({ path: path.join(__dirname, '../check', f) });
    report.built = await p.evaluate(() => document.body.innerText.match(/build (\w+)/)?.[1] ?? '');
    const pins = [];
    const only = arg('only', '');
    for (const [name, fn] of CHECKS.filter(([, fn]) => !only || only.split(',').includes(fn))) {
      const r = await p.evaluate((fn) => window[fn](true), fn);
      const by = {};
      for (const s of r.worst) (by[caseOf(s.x, s.z)] ??= []).push(s);
      if (!r.samples) {
        console.log(`${name}\n  n/a (nothing of this kind drawn on this map)`);
        report.checks.push({ name, fn, samples: 0, bad: null, note: 'n/a' });
        continue;
      }
      report.checks.push({ name, fn, samples: r.samples, bad: r.bad, cramped: r.cramped, byCase: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length])), spots: r.worst });
      console.log(`${name}\n  ${r.bad} ${r.unit} of ${r.samples} samples${r.cramped ? ` (cramped slip roads passed: ${r.cramped} m)` : ''}`);
      for (const c of [...CASES.map((c) => c.id), 'outside']) if (by[c]) console.log(`  ${c}: ${by[c].length}, worst ${by[c][0].x}, ${by[c][0].z} (${show(fn, by[c][0])})`);
      for (const s of r.worst.filter((s) => caseOf(s.x, s.z) !== 'outside').slice(0, 15)) pins.push({ ...s, check: fn, note: show(fn, s) });
    }
    // The worst spots as pins, to fly to on the bench.
    report.link = await p.evaluate((pins) => {
      const g = window.game, fly = g.fly, d = globalThis.__osm;
      if (!fly) return '';
      const at = new Date().toISOString();
      const label = { __checkSlopes: 'slope', __checkSlopeChanges: 'slope change', __checkJoinSlopes: 'join', __checkLostSurface: 'no road', __checkTaperJoins: 'merge', __checkKerbCorners: 'corner', __checkWallTops: 'wall', __checkLawnStrips: 'lawn' };
      fly.pins = pins.map((s, n) => {
        const y = d.surfaceAt(s.x, s.z);
        return { n: n + 1, x: s.x, y: +y.toFixed(1), z: s.z, note: `${label[s.check]} · ${s.note}`, cam: [s.x - 25, y + 18, s.z + 25, -0.785, -0.5], build: '', at };
      });
      return fly.link();
    }, pins);
    console.log(`\nPins link (${pins.length} spots): ${report.link}`);
    await b.close();
  } finally {
    try {
      process.kill(-srv.pid);
    } catch {}
  }
  const out = arg('out', '');
  if (out) fs.writeFileSync(out, JSON.stringify(report, null, 1));
  console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
})();
