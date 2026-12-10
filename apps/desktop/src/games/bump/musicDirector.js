// Runly Bump music by game state (F06-AFI-B). Pure: the game describes where it is, this answers which A09 track should
// sound. The player (music.js) only ever receives that answer, so every screen change, rematch, reconnection or rapid
// switch goes through one decision and the same answer twice is a no-op.
//   Jelly World (menu-loop): menu, character setup, statistics, settings, lab.
//   Jelly Friends (lobby-loop): the multiplayer lobby.
//   Crystal Rush (match-loop): from the moment play starts (the countdown keeps whatever was playing) through rounds,
//   sudden death (the ducking under priority cues does the rest) and round ends.
//   Results: Crystal Rush holds for RESULTS_HOLD_MS so the win cue and the celebration land first, then the context the
//   match came from returns (lobby online, menu solo). A rematch inside the hold keeps Crystal Rush without a restart.
//   Closed, sound off, music at 0, tab hidden: null (hidden suspends the context instead of stopping, see audio.js).
// Reconnection and pause do not change the answer: the screen and phase stay the same, so nothing restarts.
export const TRACKS = Object.freeze({
  menu: Object.freeze({ file: "menu-loop", title: "Jelly World", seconds: 80, samples: 3_840_000 }),
  lobby: Object.freeze({ file: "lobby-loop", title: "Jelly Friends", seconds: 64, samples: 3_072_000 }),
  match: Object.freeze({ file: "match-loop", title: "Crystal Rush", seconds: 60, samples: 2_880_000 }),
});
export const RESULTS_HOLD_MS = 2600;
const MENU = new Set(["menu", "setup", "stats", "settings", "lab"]);

// s: { open, audible, screen, phase, online, resultsSettled, prev } -> "menu" | "lobby" | "match" | null
export function musicTarget(s) {
  if (!s?.open || !s.audible) return null;
  if (MENU.has(s.screen)) return "menu";
  if (s.screen === "together") return "lobby";
  if (s.screen !== "match") return s.prev ?? null;
  const origin = s.online ? "lobby" : "menu";
  switch (s.phase) {
    case "countdown": return s.prev ?? origin; // the previous music carries the countdown; round 2+ is already "match"
    case "playing": case "roundEnd": return "match";
    case "matchEnd": return s.resultsSettled ? origin : "match";
    default: return s.prev ?? origin;
  }
}
