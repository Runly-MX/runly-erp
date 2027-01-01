// Pure geometry of the Day / Week hour grid (unit tested). Days are local "YYYY-MM-DD".
const MIN_MINUTES = 20; // shortest block that still fits its title
export const DAY_MINUTES = 1440;

const pad = (n) => String(n).padStart(2, "0");
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// All-day events are stored as UTC midnight with an inclusive endAt.
const utcDay = (value) => {
  const d = new Date(value);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

// Minutes of `value` within the day, clamped to it (an event that crosses midnight is cut).
function minuteIn(value, dateStr) {
  const d = new Date(value);
  const day = localDay(d);
  if (day < dateStr) return 0;
  if (day > dateStr) return DAY_MINUTES;
  return d.getHours() * 60 + d.getMinutes();
}

// Timed events of one day placed side by side when they overlap:
// [{ event, start, end, col, cols }] in minutes; col/cols is its share of the width.
export function layoutDay(events, dateStr) {
  const items = [];
  for (const event of events ?? []) {
    if (event.allDay) continue;
    const first = localDay(new Date(event.startAt));
    const last = event.endAt ? localDay(new Date(event.endAt)) : first;
    if (dateStr < first || dateStr > last) continue;
    const start = minuteIn(event.startAt, dateStr);
    const end = event.endAt ? minuteIn(event.endAt, dateStr) : start + 60;
    if (dateStr !== first && end === 0) continue; // ended exactly at midnight
    const from = Math.min(start, DAY_MINUTES - MIN_MINUTES);
    items.push({ event, start: from, end: Math.min(DAY_MINUTES, Math.max(end, from + MIN_MINUTES)) });
  }
  items.sort((a, b) => a.start - b.start || b.end - a.end);

  let group = [];
  let groupEnd = -1;
  const close = () => {
    const cols = group.reduce((n, item) => Math.max(n, item.col + 1), 0);
    for (const item of group) item.cols = cols;
    group = [];
  };
  for (const item of items) {
    if (item.start >= groupEnd) { close(); groupEnd = -1; }
    const taken = new Set(group.filter((other) => other.end > item.start).map((other) => other.col));
    item.col = 0;
    while (taken.has(item.col)) item.col += 1;
    group.push(item);
    groupEnd = Math.max(groupEnd, item.end);
  }
  close();
  return items;
}

// All-day bars over a run of consecutive days, each in the first free lane:
// [{ ev, colStart, colEnd, lane, startsHere, endsHere }].
export function laneSpans(events, days, { multiDayOnly = false } = {}) {
  const first = days[0];
  const last = days[days.length - 1];
  const spans = [];
  const seen = new Set();
  for (const ev of events ?? []) {
    if (!ev.allDay || seen.has(ev.id)) continue;
    const from = utcDay(ev.startAt);
    const to = ev.endAt ? utcDay(ev.endAt) : from;
    if (to < first || from > last || (multiDayOnly && from === to)) continue;
    seen.add(ev.id);
    spans.push({
      ev,
      colStart: days.indexOf(from < first ? first : from),
      colEnd: days.indexOf(to > last ? last : to),
      startsHere: from >= first,
      endsHere: to <= last,
    });
  }
  spans.sort((a, b) => a.colStart - b.colStart || b.colEnd - a.colEnd);
  const laneEnd = [];
  for (const span of spans) {
    let lane = laneEnd.findIndex((end) => end < span.colStart);
    if (lane === -1) lane = laneEnd.length;
    laneEnd[lane] = span.colEnd;
    span.lane = lane;
  }
  return spans;
}

// A timed event dropped on "YYYY-MM-DDTHH:MM": new start there, same duration.
export function movedTo(event, slot) {
  const startAt = new Date(slot);
  const length = event.endAt ? new Date(event.endAt) - new Date(event.startAt) : null;
  return { startAt: startAt.toISOString(), endAt: length == null ? null : new Date(startAt.getTime() + length).toISOString() };
}

// Slot `minutes` earlier, so a block lands where it was held and not by its top edge.
export function slotBefore(slot, minutes) {
  const day = slot.slice(0, 10);
  const at = Math.max(0, Number(slot.slice(11, 13)) * 60 + Number(slot.slice(14, 16)) - minutes);
  return `${day}T${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
}
