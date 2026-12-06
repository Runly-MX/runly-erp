// MirAI's visual state machine. A base state follows what the product is doing (idle / listening / thinking); a short
// transient state (greeting, success, error) plays once on top of it and returns by itself. Nothing loops forever.
// Pure: the scheduler is injected, so it is tested without timers.
export const BASE_STATES = Object.freeze(["idle", "listening", "thinking"]);
export const TRANSIENT_MS = Object.freeze({ greeting: 1200, success: 1000, error: 700 });
const PRIORITY = { greeting: 1, success: 2, error: 3 };

export function createVisualMachine({ onChange = () => {}, schedule = setTimeout, cancel = clearTimeout } = {}) {
  let base = "idle";
  let transient = null;
  let timer = null;
  const current = () => transient ?? base;
  const emit = (before) => { if (current() !== before) onChange(current()); };

  return {
    get: current,
    setBase(next) {
      if (!BASE_STATES.includes(next)) return;
      const before = current();
      // Leaving "thinking" is an answer arriving: the caller decides success or error with flash().
      base = next;
      emit(before);
    },
    // A stronger transient replaces a weaker one; a weaker one never interrupts a stronger one that is playing.
    flash(kind) {
      if (!(kind in TRANSIENT_MS)) return false;
      if (transient && PRIORITY[kind] < PRIORITY[transient]) return false;
      const before = current();
      cancel(timer);
      transient = kind;
      timer = schedule(() => { const b = current(); transient = null; timer = null; emit(b); }, TRANSIENT_MS[kind]);
      emit(before);
      return true;
    },
    dispose() { cancel(timer); timer = null; transient = null; },
  };
}
