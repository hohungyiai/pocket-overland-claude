# Fly camera and fault pins

The user's ask (29 Nov 2026): fly round a test map to look at a case up
close, and mark faults where they are instead of sending screenshots.

- In the game: the **Fly** button (top right) on the test benches
  (`?course=noses`), and on any map once a link with `?fly=1` has been opened
  on that phone (`?fly=0` turns it off again).
- Drag to look; hold the arrows to move, UP / DOWN to rise and sink; Slow /
  Fast. Keyboard: WASD or arrows, E or space up, Q or C down, Shift faster.
- **Go to…** (benches): jumps to each case.
- **Pin**, then tap the fault: a numbered pin with a note. **Pins** lists
  them (Go, Edit, remove) and **Copy pins for chat** copies a link holding
  every pin: the point tapped, the camera's view and the build it was seen on.
  Pins are kept on the phone (localStorage, per map).
- Opening such a link (`?course=…&fly=1&pins=P1.…`) loads the pins and flies to
  the first.
- `node tools/fly/pins.cjs '<link>' > spots.json` turns the pins into spots
  for the reviewer's picture rig (from where the user's camera stood, aimed at
  the pin itself rather than the exact way they were looking; and one from
  above), so a fix is shown from the user's own angle, before and after.
- While flying, the car is held still with no physics, and stays held after
  until its ground is built again; nothing is saved on a test bench.
- `?fly=x,y,z,yaw,pitch` opens flying at a view.
