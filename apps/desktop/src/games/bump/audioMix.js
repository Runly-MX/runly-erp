// Runly Bump realtime mix policy (F06-AVI). Values from mix-policy.json of Sound Collection V1 RC1 (A08); the admission
// logic follows the collection's offline reference planner, rewritten for live events: a cue is admitted, rejected or
// admitted by fading out lower-priority voices, at the moment it happens, with no look-ahead. Pure logic, no Web Audio.
//   cue: [priority, group, gain, cooldownMs]
export const MIX_POLICY = Object.freeze({
  maxVoices: 8, maxNonCritical: 5, fadeMs: 8, busGain: 0.85, ceiling: 0.78,
  groups: Object.freeze({ remote: 2, combat: 3, local: 3, critical: 4, results: 2 }),
  cues: Object.freeze({
    tick: [60, "critical", 0.78, 70], go: [85, "critical", 0.9, 180], bump: [40, "combat", 0.68, 45], hit: [65, "local", 0.85, 35],
    hitFar: [10, "remote", 0.65, 35], blocked: [55, "combat", 0.77, 45], fall: [35, "remote", 0.75, 60], fallMe: [95, "critical", 0.94, 250],
    warning: [100, "critical", 0.95, 250], sudden: [105, "critical", 0.95, 400], win: [90, "results", 0.9, 350], roundEnd: [70, "results", 0.78, 250],
    matchWin: [110, "results", 0.95, 500], matchEnd: [80, "results", 0.82, 350],
  }),
});
// Signals that keep the 3 reserved voices: critical and results groups.
export const isCritical = (cue, policy = MIX_POLICY) => ["critical", "results"].includes(policy.cues[cue]?.[1]);
// A09 priority cues (experience-policy.json duck.cues): they duck the music, and losing one is counted on its own.
export const PRIORITY_CUES = Object.freeze(["warning", "sudden", "fallMe", "win", "matchWin", "go"]);

// maxTails bounds the voices still fading after a preemption, so physical voices stay <= maxVoices + maxTails.
export function createMixer(policy = MIX_POLICY, { maxTails = 4, seenMax = 256, seenTtlMs = 10000 } = {}) {
  const voices = []; // { cue, group, priority, critical, end, fadeEnd? }
  const lastAt = new Map(), seen = new Map();
  const stats = { admitted: 0, rejected: {}, preempted: 0, cut: 0, maxVoices: 0, maxPhysical: 0, maxNonCritical: 0, priorityRejected: {}, priorityPreempted: 0, priorityCut: 0 };
  const reject = (reason, cue) => {
    stats.rejected[reason] = (stats.rejected[reason] ?? 0) + 1;
    if (PRIORITY_CUES.includes(cue)) stats.priorityRejected[reason] = (stats.priorityRejected[reason] ?? 0) + 1;
    return { ok: false, reason };
  };

  function prune(now) { for (let i = voices.length - 1; i >= 0; i--) if ((voices[i].fadeEnd ?? voices[i].end) <= now) voices.splice(i, 1); }

  // -> { ok, reason?, voice?, victims: voices to fade now, cut: fading voices to stop at once }
  function admit(cue, now, durationMs, key = null) {
    const c = policy.cues[cue];
    if (!c) return reject("unknown", cue);
    const [priority, group, , cooldown] = c, critical = isCritical(cue, policy);
    if (key !== null) {
      if (seen.has(key)) return reject("duplicate", cue);
      seen.set(key, now);
      if (seen.size > seenMax) for (const [k, t] of seen) { if (now - t > seenTtlMs || seen.size > seenMax) seen.delete(k); else break; }
    }
    if (now - (lastAt.get(cue) ?? -Infinity) < cooldown) return reject("cooldown", cue);
    prune(now);
    // Choose victims on a copy; commit only if the cue gets in (a rejected cue never silences anyone).
    let keep = voices.filter((v) => v.fadeEnd === undefined);
    const victims = [];
    const over = () => ({ group: keep.filter((v) => v.group === group).length >= policy.groups[group], non: !critical && keep.filter((v) => !v.critical).length >= policy.maxNonCritical, total: keep.length >= policy.maxVoices });
    for (let o = over(); o.group || o.non || o.total; o = over()) {
      const pick = keep.filter((v) => v.priority < priority && (!o.group || v.group === group) && (!o.non || !v.critical)).sort((a, b) => a.priority - b.priority || a.start - b.start)[0];
      if (!pick) return reject("capacity", cue);
      victims.push(pick); keep = keep.filter((v) => v !== pick);
    }
    for (const v of victims) v.fadeEnd = Math.min(v.end, now + policy.fadeMs);
    stats.preempted += victims.length;
    stats.priorityPreempted += victims.filter((v) => PRIORITY_CUES.includes(v.cue)).length;
    const tails = voices.filter((v) => v.fadeEnd !== undefined).sort((a, b) => a.fadeEnd - b.fadeEnd);
    const cut = tails.slice(0, Math.max(0, tails.length - maxTails));
    for (const v of cut) voices.splice(voices.indexOf(v), 1);
    stats.cut += cut.length;
    stats.priorityCut += cut.filter((v) => PRIORITY_CUES.includes(v.cue)).length;
    const voice = { cue, group, priority, critical, start: now, end: now + durationMs };
    voices.push(voice); lastAt.set(cue, now); stats.admitted++;
    const sounding = voices.filter((v) => v.fadeEnd === undefined);
    stats.maxVoices = Math.max(stats.maxVoices, sounding.length);
    stats.maxNonCritical = Math.max(stats.maxNonCritical, sounding.filter((v) => !v.critical).length);
    stats.maxPhysical = Math.max(stats.maxPhysical, voices.length);
    return { ok: true, voice, victims, cut };
  }

  return {
    admit,
    // A voice ended on its own (or was stopped).
    release(v) { const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); },
    active: (now) => { prune(now); return voices.length; },
    reset() { voices.length = 0; lastAt.clear(); seen.clear(); },
    // Logical voices sounding now, and those still fading after a preemption (tails).
    counts: (now) => { prune(now); const tails = voices.filter((v) => v.fadeEnd !== undefined).length; return { logical: voices.length - tails, tails }; },
    stats: () => ({ ...stats, rejected: { ...stats.rejected }, priorityRejected: { ...stats.priorityRejected } }),
  };
}
