// Runly Bump physics and timing. One table for every character: the character choice is cosmetic only (P10). Values are
// first candidates for play tests; change them here, never in the renderer. Durations are in sim ticks at 60 Hz.
export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export const BODY = Object.freeze({ radius: 0.5 });

export const MOVE = Object.freeze({
  maxSpeed: 3.2, // world units per second at full stick
  accel: 22, // speed change per second while steering
  friction: 14, // speed change per second with no input
  knockDecel: 10, // while faster than maxSpeed (knockback, dash exit): smooth decay instead of a cut
  maxAbsSpeed: 20,
  braceFactor: 0.4,
  fallDamping: 0.94, // per tick while falling
});

export const BUMP = Object.freeze({
  chargeTicks: 5, dashTicks: 11, dashSpeed: 8.5, cooldownTicks: 54,
  knock: 7.5, stunTicks: 21, recoil: 1.2, clashFactor: 0.6, clashStunTicks: 8,
});

export const BRACE = Object.freeze({ ticks: 39, cooldownTicks: 72, knockFactor: 0.35, recoil: 4, blockedStunTicks: 12 });

export const CONTACT = Object.freeze({ restitution: 0.2, iterations: 3, obstacleRestitution: 0.3 });

export const FALL = Object.freeze({ ticks: 36, respawnTicks: 60, respawnStateTicks: 24 });

export const TILE = Object.freeze({ warningTicks: 72, breakingTicks: 27 });

export const SUDDEN = Object.freeze({ stepTicks: 300, stepMul: 0.25, maxMul: 2.5 });

export const INPUT = Object.freeze({ axisMax: 127, BUMP: 1, BRACE: 2, MASK: 3 });

export const MAX_PLAYERS = 8;
