import test from "node:test";
import assert from "node:assert/strict";
import { bubbleLines, seasonalHat, heartBurst, isBirthday, momentFor, partOfDay, unreadLine } from "../miraiMoments.js";

const at = (h) => new Date(2026, 11, 5, h, 0, 0);

test("greets by time of day and sleeps late at night", () => {
  assert.equal(partOfDay(at(8)), "morning");
  assert.equal(partOfDay(at(15)), "afternoon");
  assert.equal(partOfDay(at(21)), "night");
  assert.equal(momentFor({ now: at(8), name: "Raúl" }).greeting, "Buenos días, Raúl");
  assert.equal(momentFor({ now: at(21) }).sleepy, false);
  assert.equal(momentFor({ now: at(23) }).sleepy, true);
  assert.equal(momentFor({ now: at(2) }).sleepy, true);
});

test("a holiday from the enabled calendars changes the line, mood and accessory", () => {
  const m = momentFor({ now: at(9), name: "Ana", holiday: { title: "Navidad" } });
  assert.match(m.line, /Hoy es Navidad/);
  assert.equal(m.accessory, "santa");
  assert.equal(m.mood, "happy");
  assert.equal(momentFor({ now: at(9), holiday: { title: "Día del Niño" } }).accessory, "party");
  assert.equal(momentFor({ now: at(9) }).accessory, null);
});

test("unread line and heart burst", () => {
  assert.equal(unreadLine(0), null);
  assert.equal(unreadLine(1), "Tienes 1 mensaje sin leer.");
  assert.equal(unreadLine(150), "Tienes 99+ mensajes sin leer.");
  assert.equal(heartBurst(5).length, 5);
});

test("on the person's birthday MirAI celebrates all day, even at night, over any holiday", () => {
  assert.equal(isBirthday("1990-12-05T00:00:00.000Z", at(9)), true);
  assert.equal(isBirthday("1990-12-06T00:00:00.000Z", at(9)), false);
  assert.equal(isBirthday(null, at(9)), false);
  const m = momentFor({ now: at(2), name: "Raúl", holiday: { title: "Navidad" }, birthday: true });
  assert.equal(m.birthday, true);
  assert.equal(m.sleepy, false);
  assert.match(m.line, /Feliz cumpleaños, Raúl/);
  assert.equal(m.accessory, "party");
});

test("seasonal hats follow the holiday name or the shared calendar day", () => {
  assert.equal(seasonalHat("Navidad", new Date(2026, 5, 3)), "santa");
  assert.equal(seasonalHat(null, new Date(2026, 1, 14)), "cupid");
  assert.equal(seasonalHat(null, new Date(2026, 11, 31)), "newyear");
  assert.equal(seasonalHat("Día de Muertos", new Date(2026, 5, 3)), "catrina");
  assert.equal(seasonalHat("Otro feriado", new Date(2026, 5, 3)), "party");
  assert.equal(seasonalHat(null, new Date(2026, 5, 3)), null);
});

test("bubble lines: unread first with links, app tips only for installed apps, rotation by day", () => {
  const wed = (d) => new Date(2026, 11, d, 10);
  const l = bubbleLines({ now: wed(9), notifications: 3, chat: 1, lastModule: { key: "runly.notes", name: "Notas" }, moduleKeys: ["runly.calendar"] });
  assert.deepEqual(l[0], { text: "Tienes 3 notificaciones sin leer.", to: "/app/m/runly.notifications" });
  assert.equal(l[1].to, "/app/m/runly.chat");
  assert.ok(l.some((x) => x.text === "¿Seguimos en Notas?" && x.to === "/app/m/runly.notes"));
  assert.ok(l.some((x) => x.to === "/app/m/runly.calendar"));
  assert.ok(!l.some((x) => /inventario/.test(x.text)));
  assert.equal(new Set(l.map((x) => x.text)).size, l.length);
  assert.notEqual(bubbleLines({ now: wed(9) })[0].text, bubbleLines({ now: wed(10) })[0].text);
});

test("the bubble note never repeats the greeting the page already shows", () => {
  assert.equal(momentFor({ now: at(21), name: "Raúl" }).note, "¿Algo antes de descansar?");
  assert.equal(momentFor({ now: at(9), name: "Ana", holiday: { title: "Navidad" } }).note, "Hoy es Navidad.");
  assert.match(momentFor({ now: at(9), name: "Ana", birthday: true }).note, /Feliz cumpleaños, Ana/);
});
