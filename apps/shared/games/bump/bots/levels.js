// Bot difficulty tables (F03 spec §5). Every number that shapes bot behaviour lives here, for play tests. Levels differ in
// reaction (how old the state they see is), aim, danger reading and tactics, never in physics: a bot drives the same
// input frame as a person.
export const BOT_LEVELS = Object.freeze({
  easy: Object.freeze({
    label: "Fácil",
    reactionTicks: 18, // sees opponents and tiles as they were 0.3 s ago
    thinkTicks: 24, // retarget cadence
    aimNoise: 0.38, // sideways error of the stick, fraction of the direction
    bumpRange: 1.45, // centre distance at which a Bump is considered
    bumpRate: 0.05, // chance per eligible tick
    aimDot: 0.75,
    braceChance: 0, // never braces
    engage: 0.45, // chance to chase someone at each retarget (else wanders)
    lookahead: 0, // seconds of own velocity checked for the edge; 0 = only its own tile
    avoidWarning: false,
    checkLanding: false, // may Bump itself off the island
    edgeHunter: 0,
    centreBias: 0,
  }),
  normal: Object.freeze({
    label: "Normal",
    reactionTicks: 10,
    thinkTicks: 16,
    aimNoise: 0.16,
    bumpRange: 1.9,
    bumpRate: 0.35,
    aimDot: 0.85,
    braceChance: 0.3,
    engage: 0.85,
    lookahead: 0.3,
    avoidWarning: true,
    checkLanding: true,
    edgeHunter: 0,
    centreBias: 0.2,
  }),
  hard: Object.freeze({
    label: "Difícil",
    reactionTicks: 5,
    thinkTicks: 10,
    aimNoise: 0.06,
    bumpRange: 2.25,
    bumpRate: 0.5,
    aimDot: 0.9,
    braceChance: 0.7,
    engage: 1,
    lookahead: 0.45,
    avoidWarning: true,
    checkLanding: true,
    edgeHunter: 1.6, // prefers targets near the edge and pushes them outward
    centreBias: 0.6, // keeps to the centre
  }),
});

export const BOT_LEVEL_IDS = Object.freeze(Object.keys(BOT_LEVELS));
export const MAX_REACTION_TICKS = Math.max(...Object.values(BOT_LEVELS).map((l) => l.reactionTicks));
