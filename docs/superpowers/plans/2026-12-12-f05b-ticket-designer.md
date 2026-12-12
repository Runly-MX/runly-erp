# F05-B Ticket Designer - plan

Spec: `docs/superpowers/specs/2026-12-12-f05b-ticket-designer-design.md`. One local commit per checkpoint.

- [x] CP0 Company isolation on one installation and document audit (3e960405a).
- [x] CP1 Model: block catalog, validator, layout in JS and Rust with parity vectors, starter designs, Prisma models and
  forward migration (immutable versions trigger), service and routes with per-action permissions, device distribution
  inside the receipt-profile sync (atomic, verified), snapshot reference, historical reprint, Edge bundle.
- [x] CP2 Editor in the POS admin (library, document, inspector, drag and drop, undo/redo, preview 58/80 with sale,
  refund and close samples, validation and compatibility warnings, publish, assign, import/export).
  Verified: 2026-12-12 (apps/desktop/scripts/receipt-designer-lab.mjs 11/11 in Chromium against the real routes on a
  disposable PostgreSQL; screenshots .artifacts/f05b/editor-*.png; eslint rc 0).
- [x] CP3 POS integration: test print of a template on the register without commercial effects, Edge permanent local
  authoring, template state in diagnostics.
  Verified: 2026-12-12 (cargo test 136/0/6 incl. docs::template_history_is_immutable_and_distribution_is_atomic with the
  design test print; f03a-edge-authority 3/3; edge __tests__ 10/10 incl. hybrid refusal of the template routes;
  verify-receipt-templates 10/10. Native register and Edge flows are exercised by the CP4 integrated lab).
- [x] CP4 Editor browser lab with screenshots, integrated POS Windows lab (autonomous, Edge permanent, hybrid,
  contingency), security, release performance, sequential regressions, report and master plan annex.
  Verified: 2026-12-12 (receipt-designer-lab 11/11, ticket-designer-lab 11/11 incl. release T9, edge-permanent-lab 23/23,
  edge-hybrid-pos-lab 26/26, security tests 3/3, full sequential chain in the report section 17; edge-pos 48/49 only
  B3-19, still open).
