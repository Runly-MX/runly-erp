import test from "node:test";
import assert from "node:assert/strict";
import { PULSE_MAX, buildPulseCards, withoutDismissed } from "../pulse.js";

const NOW = new Date("2026-12-03T10:00:00").getTime();
const at = (h, m = 0, day = 3) => new Date(`2026-12-${String(day).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`).toISOString();

test("nothing to say -> no cards (no empty placeholder)", () => {
  assert.deepEqual(buildPulseCards({ now: NOW }), []);
  assert.deepEqual(buildPulseCards({ now: NOW, summary: { unreadByCategory: { messages: 0 } }, events: [], tasks: { items: [] }, approvals: [] }), []);
});

test("ranks by explainable rules: imminent event > approvals > overdue > today > messages > tomorrow", () => {
  const cards = buildPulseCards({
    now: NOW,
    summary: { unreadByCategory: { messages: 3 } },
    events: [{ id: "e1", title: "Revisión", startAt: at(10, 30) }],
    approvals: [{ id: "a1", message: "Compra mayor" }],
    tasks: { items: [
      { id: "t1", title: "Vieja", dueDate: at(9, 0, 1), projectId: "p" },
      { id: "t2", title: "Hoy", dueDate: at(18), projectId: "p" },
      { id: "t3", title: "Mañana", dueDate: at(12, 0, 4), projectId: "p" },
    ] },
  });
  assert.equal(cards.length, PULSE_MAX);
  assert.deepEqual(cards.map((c) => c.id), ["event:e1", "approvals", "tasks:overdue", "tasks:today", "messages"]);
  assert.match(cards[0].detail, /Empieza en 30 min/);
  assert.ok(cards.every((c) => c.reason && c.target));
});

test("events: later today ranks below due-today tasks; past, all-day and >12 h events are skipped", () => {
  const later = buildPulseCards({ now: NOW, events: [{ id: "e2", title: "Comida", startAt: at(15) }] });
  assert.equal(later[0].priority, 70);
  assert.match(later[0].detail, /Hoy a las/);
  assert.deepEqual(buildPulseCards({ now: NOW, events: [
    { id: "past", startAt: at(8) },
    { id: "allday", startAt: at(11), allDay: true },
    { id: "far", startAt: at(9, 0, 5) },
  ] }), []);
});

test("dismissed cards return when their content changes", () => {
  const one = buildPulseCards({ now: NOW, summary: { unreadByCategory: { messages: 2 } } });
  const dismissed = { messages: one[0].signature };
  assert.deepEqual(withoutDismissed(one, dismissed), []);
  const more = buildPulseCards({ now: NOW, summary: { unreadByCategory: { messages: 4 } } });
  assert.equal(withoutDismissed(more, dismissed).length, 1);
});

test("module-declared count cards need a positive count and rank below platform rules", async () => {
  const { modulePulseCards, buildPulseCards } = await import("../pulse.js");
  const module = { key: "custom.recepcion", name: "Recepción", color: "#2563eb", launchPath: "/app/m/custom.recepcion/pendientes" };
  const widget = { key: "pend", label: "Recepciones pendientes", kind: "count", pulse: { priority: "high", reason: "Esperan revisión" } };
  assert.deepEqual(modulePulseCards([{ module, widget, total: 0 }]), []);
  const [card] = modulePulseCards([{ module, widget, total: 4 }]);
  assert.equal(card.title, "4 · Recepciones pendientes");
  assert.equal(card.target, module.launchPath);
  const all = buildPulseCards({ approvals: [{ id: "a" }], moduleCards: [card] });
  assert.deepEqual(all.map((c) => c.id), ["approvals", card.id]);
});
