# Plan: charging on card terminals

Spec: `docs/superpowers/specs/2026-12-30-pos-card-terminals-design.md`. Status: In Progress. Each block is verified and committed alone.

Verified: 2026-12-30 (blocks 1, 2, 3, 4 and 5 with `scripts/fixtures/mercado-pago-sim.mjs`: 10 tests on PostgreSQL, a browser run of 5
steps at phone and desktop sizes, `card-reader-lab` with 9 checks). Pending: a run against Mercado Pago's own virtual terminal, block 6
and block 7. What changed while building is in the spec, "As built".

1. **Accounts and terminals.** Migration (three tables), encrypted credentials with a key of its own, Mercado Pago `listReaders` and
   check, administration section. Check: unit tests, company isolation, no credentials in responses or logs.
2. **Charge on the server.** State machine, idempotency, status read, cancel, signed notice, worker sweep of `SENT` and `UNKNOWN`.
   Check: tests of every edge case against a simulated provider, then the virtual terminal.
3. **Web register.** Charge dialog states, recovery after reload, automatic reconciliation. Check: browser run at phone and desktop sizes.
4. **Installed register.** Device routes, provider tender in `tender.rs` (reference instead of approval code), recovery after a crash,
   manual record without internet. Check: tender, till, refund and Android labs plus a new card-reader lab.
5. **Refunds.** Full and partial through the provider, charges without a sale. Check: refund lab and the virtual terminal.
6. **Real terminal.** Owner: one small charge, one decline, one cancellation, one refund. Then help pages and the tutorial.
7. **Clip.** Second adapter, once Clip enables the owner's terminal.

Needed from the owner before block 1's live check: which terminal and account to start with, and its test credentials entered by the
owner in Runly (never in chat).
