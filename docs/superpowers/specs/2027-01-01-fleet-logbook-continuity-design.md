# Fleet logbook, second part: replaced odometers, Ledger, MirAI and tank capacity

Date: 2027-01-01
Status: Approved (requested by the owner on 2027-01-01; design choices delegated)
Builds on: 2027-01-01-fleet-logbook-design.md

## Problem
1. An odometer that is replaced starts over, and the logbook rejects every later reading.
2. Fuel is typed twice: in the logbook and in Ledger.
3. MirAI cannot answer who has a vehicle nor record anything in the logbook.
4. Nobody notices a load larger than the tank.

GPS and fuel cards stay out until a provider is hired.

## 1. Replaced odometer
- New kind `replacement`: `odometer_km` is the last reading of the old odometer and `new_odometer_km` where the new one starts.
- Entries keep what the odometer showed. Calculations use **total kilometres** = reading + the kilometres of earlier replacements (`withTotalKm`, `odometerOffset`, `offsetSql`). Nothing stored is rewritten.
- `GET /fleet/log/summary`: every position (`fromKm`, `toKm`, `pieces`, `stretches`, `fuel[].km`, `replacements[].km`, `services[].totalKm`) is a total; `dials` + `dialKm()` turn it into what the odometer showed; `fromOdometer`/`toOdometer` are already converted.
- It must be the newest entry of the vehicle, never during a trip. It can be corrected, and removed only while nothing was written after it.
- UI: inside "Anotar odómetro", a switch "Se cambió el odómetro". No extra button.

## 2. Ledger
- One destination per company, `instance_config` key `fleet.fuelLedger.<companyId>` = `{ accountId, categoryId, since, setBy }`. Who sets it needs `fleet.log.update`, `ledger.transactions.create` and write access to the account; that is the authorization, so drivers need no Ledger access.
- A fuel load with cost dated from `since` creates one withdrawal. `fleet_log_entry.ledger_transaction_id` is the link, written in the same database transaction with the entry row locked, so retries never duplicate.
- Editing the load updates its movement; removing it or clearing its cost voids the movement and clears the link.
- A movement the accountant deleted by hand is respected: the link stays and it is not created again.
- Best effort: a Ledger failure never loses the load. It stays pending and "Pasar pendientes" retries.

## 3. MirAI
- Reads (`fleet.log.read`): who has each vehicle and its odometer; kilometres, fuel, cost and consumption of a period. Also available through MCP.
- Actions with confirmation card: fuel load, hand out, receive, odometer reading. Same service and permissions as the screen; not exposed as MCP actions. Keys do not match the blocked pattern and are available in the panel, not in the Home until enabled.

## 4. Tank capacity
- `fleet_vehicle.tank_capacity_liters`, optional. A load over 105% of it warns in the form without blocking, is marked in the list (`over_tank`) and raises an alert in Resumen (last 30 days).

## Verification
Unit tests, disposable stack with real PostgreSQL, browser in light, dark and 390 px.
