// Client side of a Last Bump Standing match: lineup, the run object and one fixed tick. No React and no DOM, so the
// component stays a shell and this is testable in node. Slot 0 is the person; the others are bots driven through the same
// setInput door. Rules live in apps/shared (the F04 server runs them); nothing here decides an outcome.
import { DT } from "../../../../shared/games/bump/constants.js";
import { setInput, takeEvents } from "../../../../shared/games/bump/sim.js";
import { createMatch, stepMatch } from "../../../../shared/games/bump/modes/last-bump-standing.js";
import { createBotSquad } from "../../../../shared/games/bump/bots/brain.js";
import { BOT_LEVELS } from "../../../../shared/games/bump/bots/levels.js";
import { createFixedStep } from "../shared/fixedStep.js";
import { CHARACTERS, characterById } from "./catalog.js";

export const SETUP_DEFAULTS = Object.freeze({ character: "splash", bots: 3, level: "normal", roundsToWin: 2, quality: "auto", reduced: null });

// Settings read back from storage are untrusted: anything unknown falls back to the default.
export function cleanSetup(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const d = SETUP_DEFAULTS;
  return {
    character: characterById(s.character) ? s.character : d.character,
    bots: Number.isInteger(s.bots) && s.bots >= 1 && s.bots <= 7 ? s.bots : d.bots,
    level: BOT_LEVELS[s.level] ? s.level : d.level,
    roundsToWin: [1, 2, 3].includes(s.roundsToWin) ? s.roundsToWin : d.roundsToWin,
    quality: ["auto", "standard", "light"].includes(s.quality) ? s.quality : d.quality,
    reduced: typeof s.reduced === "boolean" ? s.reduced : null,
  };
}

export function newSeed() {
  const a = new Uint32Array(1);
  globalThis.crypto?.getRandomValues?.(a);
  return a[0] || 1;
}

// Person + bots. Bots take every character in a seeded order (repeats only past five); repeated names get a number so the
// HUD and the results tell them apart (the badge colour + shape + number already does on the arena).
export function lineup(setup, seed) {
  const ids = CHARACTERS.map((c) => c.id);
  const start = (seed >>> 0) % ids.length;
  const list = [{ characterId: setup.character, name: "Tú", bot: false }];
  for (let i = 0; i < setup.bots; i++) list.push({ characterId: ids[(start + i) % ids.length], bot: true });
  const seen = {};
  for (const p of list) {
    if (!p.bot) continue;
    const base = characterById(p.characterId).name;
    seen[base] = (seen[base] ?? 0) + 1;
    p.name = seen[base] > 1 ? `${base} ${seen[base]}` : base;
  }
  return list.map(({ characterId, name }) => ({ characterId, name }));
}

export function createRun(setup, seed = newSeed()) {
  const participants = lineup(setup, seed);
  const st = createMatch({ seed, participants, roundsToWin: setup.roundsToWin });
  const squad = createBotSquad(seed, participants.slice(1).map((_, i) => ({ slot: i + 1, level: setup.level })));
  return {
    st, squad, seed, setup,
    prev: new Map(), fixed: createFixedStep({ dt: DT, maxFrame: 0.25, maxSteps: 16 }),
    view: { hits: new Map(), impulses: [] }, realMs: 0, worldMs: 0,
  };
}

// One 60 Hz tick: the person's frame, the bots' frames, the mode step. -> events of this tick.
export function tickRun(r, personFrame, nowMs = 0) {
  const st = r.st;
  for (const p of st.players) r.prev.set(p.slot, { x: p.x, y: p.y });
  setInput(st, 0, personFrame);
  r.squad.drive(st, setInput);
  stepMatch(st);
  const events = takeEvents(st);
  for (const e of events) viewEvent(r, e, nowMs);
  return events;
}

// Hit flashes and impulses for the renderer from one sim event (offline ticks and online server events alike).
export function viewEvent(r, e, nowMs) {
  if (e.type === "countdown") { r.prev.clear(); r.view.hits.clear(); r.view.impulses.length = 0; } // fresh arena: no tween from the old spots
  if (e.type === "hit" || e.type === "blocked") { r.view.hits.set(e.target, { kind: e.type, at: nowMs }); r.view.hits.set(e.by, { kind: "blocked", at: nowMs }); r.view.impulses.push({ ...e, at: nowMs }); }
  if (e.type === "clash") { r.view.hits.set(e.a, { kind: "clash", at: nowMs }); r.view.hits.set(e.b, { kind: "clash", at: nowMs }); }
  if (r.view.impulses.length > 16) r.view.impulses.splice(0, r.view.impulses.length - 16);
}

// What the HUD shows, as one comparable value (React state changes only when it does).
export function hudOf(st) {
  const m = st.mode;
  const last = m.rounds[m.rounds.length - 1] ?? null;
  return {
    phase: m.phase, round: m.round, maxRounds: m.maxRounds, roundsToWin: m.roundsToWin,
    countdown: m.phase === "countdown" ? Math.max(1, Math.ceil((m.countdownTicks - m.phaseTicks) / 60)) : 0,
    go: m.phase === "playing" && st.tick < 40,
    standing: m.outAt.filter((t) => t < 0).length, total: m.participants.length,
    out: m.outAt.map((t) => t >= 0), wins: [...m.wins], sudden: !!st.sudden?.active,
    seconds: m.phase === "playing" ? Math.floor(st.tick * DT) : 0,
    lastRound: last && m.phase !== "playing" && m.phase !== "countdown" ? last : null,
    result: m.result,
  };
}
export const hudKey = (h) => `${h.phase}|${h.round}|${h.countdown}|${h.go}|${h.standing}|${h.out.join("")}|${h.wins.join(",")}|${h.sudden}|${h.seconds}`;
