import test from "node:test";
import assert from "node:assert/strict";
import { laneSpans, layoutDay, movedTo, slotBefore } from "../time-grid.js";

const timed = (id, from, to) => ({ id, startAt: new Date(from).toISOString(), endAt: to ? new Date(to).toISOString() : null });
const allDay = (id, from, to = from) => ({ id, allDay: true, startAt: `${from}T00:00:00.000Z`, endAt: `${to}T00:00:00.000Z` });

test("overlapping events share the width and the next group starts over", () => {
  const out = layoutDay([
    timed("a", "2027-01-04T09:00", "2027-01-04T11:00"),
    timed("b", "2027-01-04T10:00", "2027-01-04T12:00"),
    timed("c", "2027-01-04T11:00", "2027-01-04T11:30"),
    timed("d", "2027-01-04T12:00", "2027-01-04T13:00"),
  ], "2027-01-04");
  assert.deepEqual(out.map(({ event, col, cols }) => [event.id, col, cols]), [["a", 0, 2], ["b", 1, 2], ["c", 0, 2], ["d", 0, 1]]);
});

test("an event that crosses midnight is cut on each day and gone when it ends at 00:00", () => {
  const late = timed("n", "2027-01-04T22:00", "2027-01-05T01:00");
  assert.deepEqual(layoutDay([late], "2027-01-04").map((i) => [i.start, i.end]), [[1320, 1440]]);
  assert.deepEqual(layoutDay([late], "2027-01-05").map((i) => [i.start, i.end]), [[0, 60]]);
  assert.equal(layoutDay([timed("m", "2027-01-04T22:00", "2027-01-05T00:00")], "2027-01-05").length, 0);
});

test("very short and last-minute events keep a readable block inside the day", () => {
  assert.deepEqual(layoutDay([timed("s", "2027-01-04T23:55", "2027-01-04T23:59")], "2027-01-04").map((i) => [i.start, i.end]), [[1420, 1440]]);
});

test("all-day bars take the first free lane and are clipped to the days shown", () => {
  const days = ["2027-01-03", "2027-01-04", "2027-01-05"];
  const spans = laneSpans([allDay("x", "2027-01-01", "2027-01-04"), allDay("y", "2027-01-04", "2027-01-09"), allDay("z", "2027-01-05")], days);
  assert.deepEqual(spans.map((s) => [s.ev.id, s.colStart, s.colEnd, s.lane, s.startsHere, s.endsHere]), [
    ["x", 0, 1, 0, false, true], ["y", 1, 2, 1, true, false], ["z", 2, 2, 0, true, true],
  ]);
  assert.deepEqual(laneSpans([allDay("z", "2027-01-05")], days, { multiDayOnly: true }), []);
});

test("a dropped event keeps its duration and the point where it was held", () => {
  const moved = movedTo(timed("a", "2027-01-04T09:00", "2027-01-04T10:30"), "2027-01-06T14:30");
  assert.equal(new Date(moved.startAt).getTime(), new Date("2027-01-06T14:30").getTime());
  assert.equal(new Date(moved.endAt) - new Date(moved.startAt), 90 * 60_000);
  assert.equal(slotBefore("2027-01-06T14:30", 60), "2027-01-06T13:30");
  assert.equal(slotBefore("2027-01-06T00:30", 60), "2027-01-06T00:00");
});
