// Pocket Overland: whole-Singapore expressway and major-road network, for the
// interchange survey (analysis only; not used by the game's map builder).
// Data (c) OpenStreetMap contributors, ODbL 1.0.
// bbox (S,W,N,E) = 1.20, 103.59, 1.48, 104.10
[out:json][timeout:300][bbox:1.20,103.59,1.48,104.10];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link)$"];
);
out body geom;
