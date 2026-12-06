// What MirAI's mark says and wears on the Home: a greeting by time of day, a sleepy night,
// today's holiday from the calendars the person enabled, and a nudge for unread messages.
// Pure (no React, no clock): node --test.
export function partOfDay(date) {
  const h = date.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 19) return "afternoon";
  return "night";
}

const GREETING = { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches" };
const TAIL = {
  morning: "Que sea un gran día.",
  afternoon: "¿En qué te ayudo esta tarde?",
  night: "¿Algo antes de descansar?",
};

// holidays: today's events from holidaysForYear (any shape with `title`), first one wins.
// -> { greeting, line, accessory: null|"party"|"santa", sleepy, mood: "idle"|"happy" }
// birthDate: the person's own date of birth (ISO string/Date); the day and month decide, in UTC like the stored date.
export function isBirthday(birthDate, now = new Date()) {
  const b = birthDate ? new Date(birthDate) : null;
  if (!b || Number.isNaN(b.getTime())) return false;
  return b.getUTCMonth() === now.getMonth() && b.getUTCDate() === now.getDate();
}

// The hat a date calls for: by holiday name, or by calendar day for the ones every calendar shares.
export function seasonalHat(title, now) {
  const md = `${now.getMonth() + 1}-${now.getDate()}`;
  if (/navidad|nochebuena/i.test(title ?? "")) return "santa";
  if (/a[nñ]o nuevo|new year/i.test(title ?? "") || md === "12-31" || md === "1-1") return "newyear";
  if (/valent[ií]n|amor y|valentine/i.test(title ?? "") || md === "2-14") return "cupid";
  if (/muertos|dead/i.test(title ?? "") || md === "11-2") return "catrina";
  if (/independencia/i.test(title ?? "") || md === "9-16") return "charro";
  return title ? "party" : null;
}

export function momentFor({ now = new Date(), name = "", holiday = null, birthday = false } = {}) {
  const part = partOfDay(now);
  const who = name ? `, ${name}` : "";
  const title = holiday?.title ?? null;
  const sleepy = part === "night" && (now.getHours() >= 23 || now.getHours() < 5);
  if (birthday) {
    return { part, greeting: `¡Feliz cumpleaños${who}!`, line: `¡Feliz cumpleaños${who}! Hoy el día es tuyo.`, note: `¡Feliz cumpleaños${who}! Hoy el día es tuyo.`, // the page already says hello: the bubble only adds what is new
    accessory: "party", sleepy: false, mood: "happy", birthday: true };
  }
  return {
    part,
    greeting: `${GREETING[part]}${who}`,
    line: title ? `${GREETING[part]}${who}. Hoy es ${title}.` : `${GREETING[part]}${who}. ${TAIL[part]}`,
    note: title ? `Hoy es ${title}.` : TAIL[part],
    accessory: seasonalHat(title, now),
    sleepy,
    mood: title || seasonalHat(null, now) ? "happy" : "idle",
  };
}

export function unreadLine(count) {
  if (!count || count < 1) return null;
  return count === 1 ? "Tienes 1 mensaje sin leer." : `Tienes ${count > 99 ? "99+" : count} mensajes sin leer.`;
}

// Sparks of a burst: deterministic spread (no Math.random in render), angles in degrees from straight up.
export function heartBurst(count = 7) {
  return Array.from({ length: count }, (_, i) => ({
    i,
    angle: -50 + (100 * i) / Math.max(count - 1, 1),
    rise: 46 + ((i * 17) % 28),
    delay: i * 45,
  }));
}
