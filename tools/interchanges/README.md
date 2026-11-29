# Interchange test bench

Whole expressway interchanges cut from the redrawn east map, to work out
their construction (heights, walls, noses, kerbs, ramp joins) and fly round
them before the full map. Plan: https://claude.ai/artifact/R4FWF3VFQpowVod1emCv5K

- `cases.json`: one box per case (`x`, `z`, half size `r`), the rules it tests, where the car starts.
- `npm run maps:interchanges` cuts `public/maps/interchanges.json` (part of `npm run maps`).
- Open `?course=interchanges` (not in the menu). Fly is on; "Go to…" jumps to each case.
- While flying, the switches on the right (src/benchview.ts): Trees, Buildings (hide them),
  Levels (tint roads and walls by height above the dry ground: yellow climbing,
  blue first level, orange second, red higher, purple below ground), Cut (cut away
  everything more than 20 / 12 / 6 m above the ground under the camera, to look under a deck).
- Never saves the journey (like the nose bench).

Phase 2 (planned): bench-only cases from outside the east (CTE/PIE, AYE over
West Coast Highway, Lornie viaducts, TPE/KPE whole), from data/osm/sg-expressways.
