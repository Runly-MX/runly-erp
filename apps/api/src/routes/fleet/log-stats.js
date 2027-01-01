// Pure calculations of the vehicle logbook. Entries are fleet_log_entry rows of
// ONE vehicle; positions are odometer kilometres. When an odometer is replaced
// the new one starts over, so entries first go through `withTotalKm` and every
// position below is the vehicle's total kilometres, which never goes down.

const HIGH_CONSUMPTION_RATIO = 0.8;
const MIN_BASELINE_STRETCHES = 3;

const byOdometer = (a, b) => a.odometer_km - b.odometer_km || new Date(a.occurred_at) - new Date(b.occurred_at);
const sum = (rows, pick) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);

// Kilometres between two full tanks over the litres loaded after the first one.
// Partial loads add litres to the stretch; `missed_previous` says a load was
// never recorded, so the stretch that ends there cannot be measured.
export function fuelStretches(fuelEntries) {
  const out = [];
  let lastFullKm = null;
  let liters = 0;
  for (const entry of [...fuelEntries].sort(byOdometer)) {
    if (entry.missed_previous) lastFullKm = null;
    liters += Number(entry.liters);
    if (!entry.full_tank) continue;
    const km = lastFullKm === null ? 0 : entry.odometer_km - lastFullKm;
    if (km > 0) {
      const kmPerLiter = km / liters;
      const earlier = out.length >= MIN_BASELINE_STRETCHES ? sum(out, (s) => s.km) / sum(out, (s) => s.liters) : null;
      out.push({
        entryId: entry.id,
        occurredAt: entry.occurred_at,
        fromKm: lastFullKm,
        toKm: entry.odometer_km,
        km,
        liters,
        kmPerLiter,
        usualKmPerLiter: earlier,
        high: earlier !== null && kmPerLiter < earlier * HIGH_CONSUMPTION_RATIO,
      });
    }
    lastFullKm = entry.odometer_km;
    liters = 0;
  }
  return out;
}

// The road between two odometer positions: one piece per trip and a "gap" for
// every kilometre that no trip covers. An open trip runs up to the last reading.
export function roadPieces(trips, fromKm, toKm) {
  const pieces = [];
  let at = fromKm;
  for (const trip of [...trips].sort(byOdometer)) {
    const start = Math.max(trip.odometer_km, at);
    const end = Math.min(trip.end_odometer_km ?? toKm, toKm);
    if (end <= start) continue;
    if (start > at) pieces.push({ type: "gap", fromKm: at, toKm: start, km: start - at });
    pieces.push({
      type: "trip", entryId: trip.id, driverId: trip.driver_id, fromKm: start, toKm: end, km: end - start, open: !trip.ended_at,
    });
    at = end;
  }
  if (toKm > at) pieces.push({ type: "gap", fromKm: at, toKm, km: toKm - at });
  return pieces;
}

// One vehicle in a period. `entries` are the ones of the period, `fuelHistory`
// also brings earlier loads (a stretch may start before the period).
export function summarizeVehicle({ entries, fuelHistory, fromKm, toKm, from }) {
  const fuel = entries.filter((e) => e.kind === "fuel");
  const trips = entries.filter((e) => e.kind === "trip");
  const hasRoad = fromKm !== null && toKm !== null;
  const km = hasRoad ? Math.max(0, toKm - fromKm) : 0;
  const pieces = hasRoad ? roadPieces(trips, fromKm, toKm) : [];
  const stretches = fuelStretches(fuelHistory).filter((s) => new Date(s.occurredAt) >= from);
  const cost = sum(fuel, (e) => e.total_cost);
  const measuredLiters = sum(stretches, (s) => s.liters);
  return {
    km,
    fromKm,
    toKm,
    liters: sum(fuel, (e) => e.liters),
    cost,
    fuelLoads: fuel.length,
    trips: trips.length,
    measuredKm: sum(stretches, (s) => s.km),
    measuredLiters,
    kmPerLiter: measuredLiters ? sum(stretches, (s) => s.km) / measuredLiters : null,
    costPerKm: km && cost ? cost / km : null,
    untrackedKm: sum(pieces.filter((p) => p.type === "gap"), (p) => p.km),
    pieces,
    stretches,
  };
}

export function summarizeDrivers(entries, pieces) {
  const drivers = new Map();
  const of = (id, name) => {
    if (!drivers.has(id)) drivers.set(id, { driverId: id, name, trips: 0, km: 0, minutes: 0, liters: 0, cost: 0 });
    return drivers.get(id);
  };
  for (const e of entries) {
    if (!e.driver_id) continue;
    const row = of(e.driver_id, e.driver_name);
    if (e.kind === "trip") {
      row.trips += 1;
      if (e.ended_at) row.minutes += Math.round((new Date(e.ended_at) - new Date(e.occurred_at)) / 60000);
    }
    if (e.kind === "fuel") {
      row.liters += Number(e.liters) || 0;
      row.cost += Number(e.total_cost) || 0;
    }
  }
  for (const piece of pieces) if (piece.type === "trip" && drivers.has(piece.driverId)) drivers.get(piece.driverId).km += piece.km;
  return [...drivers.values()].sort((a, b) => b.km - a.km || a.name.localeCompare(b.name, "es"));
}

const timeOf = (value) => new Date(value).getTime();
const NEWEST = "\uffff"; // a row without id is being created: it goes after everything in its minute

// Kilometres to add to what the odometer showed at a moment. The ids are
// UUIDv7, so they order the entries of the same minute.
export function odometerOffset(replacements, at, id = NEWEST) {
  const time = timeOf(at);
  return replacements
    .filter((r) => timeOf(r.occurred_at) < time || (timeOf(r.occurred_at) === time && (r.id ?? NEWEST) < id))
    .reduce((acc, r) => acc + r.odometer_km - r.new_odometer_km, 0);
}

// Same entries with their odometer as total kilometres.
export function withTotalKm(entries, replacements) {
  if (!replacements.length) return entries;
  return entries.map((e) => ({
    ...e,
    odometer_km: e.odometer_km + odometerOffset(replacements, e.occurred_at, e.id),
    ...(e.ended_at ? { end_odometer_km: e.end_odometer_km + odometerOffset(replacements, e.ended_at, e.id) } : {}),
  }));
}

// The odometers a vehicle has had: from which total each one counts and what
// to subtract to read what it showed. One without an offset is always there.
export function odometerDials(replacements) {
  let offset = 0;
  const dials = [{ fromKm: 0, offset }];
  for (const r of [...replacements].sort((a, b) => timeOf(a.occurred_at) - timeOf(b.occurred_at) || (a.id < b.id ? -1 : 1))) {
    const fromKm = r.odometer_km + offset;
    offset = fromKm - r.new_odometer_km;
    dials.push({ fromKm, offset });
  }
  return dials;
}

// What the odometer showed at a total. `closing` reads the end of a stretch,
// where a replacement at that very point has not happened yet.
export function dialKm(dials, totalKm, { closing = false } = {}) {
  const dial = dials.findLast((d) => (closing ? d.fromKm < totalKm : d.fromKm <= totalKm)) ?? dials[0];
  return totalKm - dial.offset;
}

// Each entry is one or two readings; `total` is what compares, `km` what the odometer showed.
function readings(entry, replacements) {
  const read = (at, km) => ({ entry, at: timeOf(at), km, total: km + odometerOffset(replacements, at, entry.id) });
  const start = read(entry.occurred_at, entry.odometer_km);
  return entry.ended_at ? [start, read(entry.ended_at, entry.end_odometer_km)] : [start];
}

const isLater = (entry, at) => Math.max(timeOf(entry.occurred_at), entry.ended_at ? timeOf(entry.ended_at) : 0) > at;
const spans = (trip, at) => timeOf(trip.occurred_at) < at && (!trip.ended_at || timeOf(trip.ended_at) > at);

// Entries written after an odometer replacement: they were read on the new one,
// so the replacement can no longer be removed or moved past them.
export const laterThan = (entries, replacement) => entries.filter((e) => isLater(e, timeOf(replacement.occurred_at)) || (timeOf(e.occurred_at) === timeOf(replacement.occurred_at) && e.id > (replacement.id ?? NEWEST)));

// Why `candidate` cannot be saved beside the vehicle's other entries, or null:
// the odometer never goes down unless it is replaced, and two trips cannot
// share the same moment. Forms work in minutes: a new entry (`before` is null)
// goes after the ones already in its minute.
export function findConflict(others, candidate, { before = null } = {}) {
  const mineRow = before ? { ...candidate, id: before.id } : candidate;
  const replacing = candidate.kind === "replacement";
  const replacements = [...others.filter((e) => e.kind === "replacement"), ...(replacing ? [mineRow] : [])];
  const trips = others.filter((e) => e.kind === "trip");

  if (replacing) {
    const at = timeOf(candidate.occurred_at);
    const inTrip = trips.find((t) => spans(t, at));
    if (inTrip) return { reason: "replaced-in-trip", other: { entry: inTrip } };
    const after = laterThan(others, mineRow);
    const allowed = before ? laterThan(others, before) : [];
    if (after.length !== allowed.length || after.some((e) => !allowed.includes(e))) return { reason: "not-latest", other: { entry: after[0] ?? allowed[0] } };
  }

  const taken = others.flatMap((e) => readings(e, replacements));
  for (const mine of readings(mineRow, replacements)) {
    const ahead = taken.filter((r) => (r.at < mine.at || (!before && r.at === mine.at)) && r.total > mine.total).sort((a, b) => b.total - a.total)[0];
    if (ahead) return { reason: "below", km: mine.km, other: ahead };
    const behind = taken.filter((r) => r.at > mine.at && r.total < mine.total).sort((a, b) => a.total - b.total)[0];
    if (behind) return { reason: "above", km: mine.km, other: behind };
  }
  if (candidate.kind !== "trip") return null;
  const replaced = replacements.find((r) => spans(candidate, timeOf(r.occurred_at)));
  if (replaced) return { reason: "replaced-in-trip", other: { entry: replaced } };
  const start = timeOf(candidate.occurred_at);
  const end = candidate.ended_at ? timeOf(candidate.ended_at) : Infinity;
  const overlap = trips.find((e) => timeOf(e.occurred_at) < end && (e.ended_at ? timeOf(e.ended_at) : Infinity) > start);
  return overlap ? { reason: "overlap", other: { entry: overlap } } : null;
}
