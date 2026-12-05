import test from "node:test";
import assert from "node:assert/strict";
import { heartBurst, momentFor, partOfDay, unreadLine } from "../miraiMoments.js";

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
