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

const BY_PART = {
  morning: ["Que sea un gran día.", "¿Empezamos por lo pendiente?", "Un café y a darle.", "Si necesitas un dato, solo pregúntame."],
  afternoon: ["¿En qué te ayudo esta tarde?", "Buen momento para revisar pendientes.", "¿Un respiro? Yo sigo aquí.", "Si necesitas un dato, solo pregúntame."],
  night: ["¿Algo antes de descansar?", "Deja una nota para mañana y desconecta.", "Mañana seguimos, yo cuido todo."],
};
const BY_WEEKDAY = {
  1: "Arranca la semana, ¿revisamos la agenda?",
  5: "Ya es viernes, cerremos bien la semana.",
  6: "Es fin de semana: no olvides descansar.",
  0: "Es fin de semana: no olvides descansar.",
};
// Only for apps the person has; `to` makes the bubble a shortcut.
const MODULE_TIPS = [
  ["runly.calendar", "Puedes programar una reunión desde aquí mismo.", "/app/m/runly.calendar"],
  ["runly.notes", "¿Una idea suelta? Guárdala en una nota rápida.", "/app/m/runly.notes"],
  ["runly.projects", "Tus tareas te esperan en Mi trabajo.", null],
  ["runly.inventory", "Pregúntame por existencias o movimientos del inventario.", null],
];
const GENERAL_TIPS = ["Adjunta un archivo y te ayudo a entenderlo.","Pulsa Ctrl K para buscar o hacer lo que sea.", "Tócame dos veces y verás.", "Arrástrame si te aburres un poco."];

// Everything MirAI can say right now, most relevant first: unread items, the last app, the day, tips.
// -> [{ text, to: string|null }]
export function bubbleLines({ now = new Date(), notifications = 0, chat = 0, lastModule = null, moduleKeys = [] } = {}) {
  const part = partOfDay(now);
  const lines = [];
  if (notifications > 0) lines.push({ text: notifications === 1 ? "Tienes 1 notificación sin leer." : `Tienes ${notifications > 99 ? "99+" : notifications} notificaciones sin leer.`, to: "/app/m/runly.notifications" });
  if (chat > 0) lines.push({ text: unreadLine(chat), to: "/app/m/runly.chat" });
  if (part === "night" && (now.getHours() >= 23 || now.getHours() < 5)) lines.push({ text: "Ya es tarde, descansa un poco.", to: null });
  if (BY_WEEKDAY[now.getDay()]) lines.push({ text: BY_WEEKDAY[now.getDay()], to: null });
  const has = new Set(moduleKeys);
  const tips = [
    ...(lastModule?.name && lastModule.key ? [{ text: `¿Seguimos en ${lastModule.name}?`, to: `/app/m/${lastModule.key}` }] : []),
    ...BY_PART[part].map((text) => ({ text, to: null })),
    ...MODULE_TIPS.filter(([k]) => has.has(k)).map(([, text, to]) => ({ text, to })),
    ...GENERAL_TIPS.map((text) => ({ text, to: null })),
  ];
  // Rotate by day so each day opens on a different line.
  const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  const start = day % tips.length;
  return [...lines, ...tips.slice(start), ...tips.slice(0, start)];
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
