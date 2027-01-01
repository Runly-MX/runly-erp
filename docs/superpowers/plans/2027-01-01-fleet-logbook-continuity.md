# Fleet logbook continuity: plan

Spec: `docs/superpowers/specs/2027-01-01-fleet-logbook-continuity-design.md`

Status: done locally, not deployed.

## Tasks

- [x] Base: migration `20270319000000_fleet_logbook_continuity`, schema, validators, total-kilometre math, service and dashboard. Verified: 2027-01-01 (75 fleet API tests; replaced odometer checked against a disposable PostgreSQL)
- [x] Ledger: bridge, setting, endpoints, SDK, dialog in the logbook Verified: 2027-01-01 (disposable PostgreSQL: post, correct, void, two syncs at once without duplicates, movement voided by hand stays voided)
- [x] MirAI: two reads and four confirmed actions Verified: 2027-01-01 (unit tests plus every tool and action on the disposable PostgreSQL; not tried with a real model)
- [x] Screens: odometer replacement, tank capacity, road marks, exports Verified: 2027-01-01 (click-through in the browser lab)
- [x] Help and capability docs Verified: 2027-01-01 (texts checked against the screens; developer docs snapshot regenerated)
- [x] Integration: tests, lint, web build, disposable lab, screenshots in light, dark and 390 px Verified: 2027-01-01 (2670 tests pass and 1 fails: the installer devkit snapshot misses AlertPills, from an earlier UI change)

## Out of scope

GPS and fuel cards, until there is a provider.

## Rollout

The migration only adds columns, an index and constraints. It is applied by the API image on start, with the next release.
