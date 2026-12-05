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
export function momentFor({ now = new Date(), name = "", holiday = null } = {}) {
  const part = partOfDay(now);
  const who = name ? `, ${name}` : "";
  const title = holiday?.title ?? null;
  const christmas = title && /navidad|nochebuena/i.test(title);
  const sleepy = part === "night" && (now.getHours() >= 23 || now.getHours() < 5);
  return {
    part,
    greeting: `${GREETING[part]}${who}`,
    line: title ? `${GREETING[part]}${who}. Hoy es ${title}.` : `${GREETING[part]}${who}. ${TAIL[part]}`,
    accessory: title ? (christmas ? "santa" : "party") : null,
    sleepy,
    mood: title ? "happy" : "idle",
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
