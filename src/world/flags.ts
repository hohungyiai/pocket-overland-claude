// The page's own link settings (?debug, ?mainbuild, ...). In the map's
// background worker `location` is the worker script's, so the page hands
// its own over when it starts the worker (see tileworker.ts).
export const pageSearch = (): string =>
  (globalThis as { __pageSearch?: string }).__pageSearch ?? (typeof location !== 'undefined' ? location.search : '');
