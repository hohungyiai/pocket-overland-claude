// Turns the user's pins (the code or link from the Fly camera's "Copy pins
// for chat", see src/flycam.ts) into picture spots for the reviewer's rig:
// for each pin, the user's own view and one from above.
//
//   node tools/fly/pins.cjs '<link or code>' > spots.json
//   node /mnt/project-files/tools/reviewer/shoot.cjs --dist dist --spots spots.json --course <course> --out DIR
//
// It prints the course and build the pins were made on, and each note, to stderr.
const arg = process.argv[2] ?? '';
const m = arg.match(/P1\.([A-Za-z0-9_-]+)/);
if (!m) {
  console.error('No pins code (P1....) found in the argument.');
  process.exit(1);
}
const j = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
console.error(`course ${j.c}, build ${j.b}, ${j.p.length} pin(s)`);
const spots = [];
for (const [n, x, y, z, note, cam, build, at] of j.p) {
  console.error(`  pin ${n} at ${x},${z} (y ${y}), build ${build}, ${at}: ${note || '(no note)'}`);
  spots.push({ id: `pin${n}-view`, x, z, y, view: 'driver', from: [cam[0], cam[2]], fromY: cam[1], eye: 0, look: [x, z], lookY: y, fov: 60 });
  spots.push({ id: `pin${n}-top`, x, z, y, view: 'top', span: 20, clip: 4 });
}
console.log(JSON.stringify(spots, null, 1));
