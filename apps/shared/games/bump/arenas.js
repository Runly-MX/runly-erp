// Arena registry (sim side): geometry and rules data only. Art lives in the desktop catalog; nothing here reads a bitmap.
// crystal-islands follows arenas/crystal-islands/arena-contract.json 1.0.0-rc.1 (Founder E09): flat-top axial hexes of
// circumradius 1; lab values (radius options, collapse timing) are provisional.
export const ARENAS = Object.freeze({
  "crystal-islands": Object.freeze({
    id: "crystal-islands",
    version: "1.0.0",
    contractVersion: "1.0.0-rc.1",
    radiusOptions: Object.freeze([2, 3, 4]),
    defaultRadius: 3, // P11
    minRing: 1, // P9: collapse stops with rings 0-1 left
    crystal: Object.freeze({ radius: 0.65 }),
    maxPlayers: 8,
  }),
});

export const arenaById = (id) => ARENAS[id] ?? null;
