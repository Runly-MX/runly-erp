# Fleet logbook: odometer, fuel and vehicle use

Date: 2027-01-01
Status: Approved (requested by the owner on 2027-01-01; design choices delegated)
Plan file: docs/superpowers/plans/2027-01-01-fleet-logbook.md

## 1. Feature title
Bitácora of `runly.fleet`.

## 2. Status
Approved.

## 3. Context
`2026-12-31-shared-record-screens-design.md` left this out on purpose (non-goal 1). Today the only odometer value is an optional field of a maintenance report.

## 4. Problem
The company cannot tell how far a vehicle went, what it consumes, what a kilometre costs, who was using it, or which kilometres nobody accounted for.

## 5. Goals
1. Record fuel loads, trips (who, from, until, destination) and plain odometer readings in seconds, also from a phone.
2. Current odometer of every vehicle, without typing it twice.
3. Real consumption (km/l), cost per km, and a warning when a vehicle consumes more than usual.
4. See who has each vehicle now.
5. Show the kilometres with no trip recorded.
6. Period report in PDF and Excel.

## 6. Non-goals
GPS or telematics, routes on a map, fuel cards, tank capacity checks, odometer replacement, electric charging, posting fuel to Ledger, MirAI and MCP actions.

## 7. User stories
- As a driver, I take a vehicle and return it stating the odometer.
- As a fleet manager, I see which unit consumes more than usual and which kilometres lack a driver.
- As an administrator, I download the month's log to justify the fuel expense.

## 8. UX requirements
Signature element, **the road** (`RoadStrip`): the horizontal axis is the odometer, not time.
- Trips are stretches of road in their driver's colour.
- Kilometres travelled without a trip are hatched, with their total.
- Fuel loads are pins whose height is the litres; a maintenance report is a diamond.
- Every mark has a tooltip and is a button; the entry list under it is the table view of the same data.

Second element, **the odometer** (`Odometer`): the current reading on drum digits. It rolls only when the value changes and is still under reduced motion. Everything else stays quiet: shared glass cards, Runly text styles, no uppercase labels.

Screen "Bitácora": actions (Registrar carga, Dar salida, export); "En uso ahora" with Recibir; period, vehicle and driver filters; totals; one row per vehicle with its road; entries.
Vehicle record: tab "Bitácora" with the odometer, road, consumption by load and latest entries.
Driver colours follow the driver (first appearance, seven slots, then neutral); the legend names them.

## 9. Routes/screens
`/app/m/runly.fleet/logbook`; tab in `/app/m/runly.fleet/vehicles/:id`.

## 10. Data model
One table `fleet_log_entry`: `kind` (`fuel`, `trip`, `reading`), `vehicle_id`, `driver_id`, `occurred_at`, `odometer_km`, `ended_at`, `end_odometer_km`, `destination`, `liters`, `full_tank`, `missed_previous`, `total_cost`, `station`, `receipt_file_asset_id`, `notes`, `created_by_profile_id`, `enabled`. One table because all three are readings of the same odometer and must be validated together.
An open trip has `ended_at` null; a partial unique index allows one per vehicle.

## 11. Prisma impact
Model `FleetLogEntry` and one forward migration.

## 12. API contract
| Endpoint | Permission |
|---|---|
| `GET /fleet/log?from&to&vehicle_id&driver_id&kind&page&pageSize` | `fleet.log.read` |
| `GET /fleet/log/summary?from&to&vehicle_id&driver_id` | `fleet.log.read` |
| `GET /fleet/log/options` (vehicles with odometer and open trip, drivers) | `fleet.log.read` |
| `POST /fleet/log`, `PATCH /fleet/log/:id` | `fleet.log.create`, `fleet.log.update` |
| `POST /fleet/log/:id/finish` | `fleet.log.create` |
| `DELETE /fleet/log/:id` (soft) | `fleet.log.delete` |
| `GET /fleet/log/export?format=xlsx\|pdf` + filters | `fleet.log.read` |

Rules:
- The odometer never goes down: a reading is rejected with the conflicting date and value.
- Consumption uses full tanks: kilometres between two full tanks divided by the litres loaded after the first. Partial loads accumulate. `missed_previous` restarts the calculation.
- "High consumption" is a stretch 20% below the vehicle's own average of at least three earlier stretches.
- Cost per km is the cost of fuel in the period divided by its kilometres.

## 13. SDK contract
`runly.fleet.log.{list, summary, options, create, update, finish, remove, export}`.

## 14. Validator contract
`routes/fleet/validators.js`, like the rest of the module.

## 15. Module manifest impact
Model, owned table, permissions, navigation and version.

## 16. Navigation impact
"Bitácora" after "Vehículos".

## 17. Blueprint impact
The shared record tabs accept `tab: "logbook"`.

## 18. RBAC/permissions
`fleet.log.read|create|update|delete`. Without `read` the tab and the menu entry are hidden. Create includes returning a vehicle.

## 19. Multi-company behavior
Every query filters by company; vehicle, driver and receipt must belong to it.

## 20. Files/storage impact
Receipt photo as a FileAsset of the vehicle (`FleetVehicle`), so its visibility rules apply.

## 21. Export/import requirements
Excel (units, drivers, entries) and PDF, both with the active filters. No import.

## 22. Audit log requirements
Create, update, finish and delete.

## 23. Edge cases
- First load of a vehicle: no consumption yet, and the screen says why.
- Entry dated in the past: validated against the previous and the next reading.
- Two people take the same vehicle at once: the index rejects the second.
- Concurrent readings: writes lock the vehicle row.
- A maintenance report odometer counts for the current odometer but does not block entries.
- Days follow the instance time zone.

## 24. Risks
A mistyped reading blocks later ones until corrected; the error names the entry.

## 25. Acceptance criteria
Goals 1 to 6 work in the browser, in light, dark and at 390 px.

## 26. Verification plan
Unit tests for the calculations and validation rules, real database run through the API, browser run with screenshots, both exports opened.

## 27. Rollout
Migration and seed on deploy.

## 28. Open questions
Tank capacity and odometer replacement, if the owner asks.
