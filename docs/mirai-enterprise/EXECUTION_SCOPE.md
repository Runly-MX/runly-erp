# MirAI shared execution scope: reusable contracts

Single store: the MCP intelligence store (`mcp_state`, `kind = 'intelligence'`). MirAI adds no store. Code: `apps/api/src/routes/chat/mirai-execution-scope.js`.

## Contract

- Binding: `{ ownerId: authUserId, grantId: "mirai:<conversationId>", companyId }`. MCP keeps its OAuth grant id; nothing in MCP changed.
- A row is readable only when owner, company and grant all match, it has not expired (default 900 s, renewable to 1 h) and the access fingerprint (permissions, scope, schema) still matches. Using a selection revalidates every record against the caller's current permissions.
- No conversation, no binding: the scope fails closed.
- Quotas of the store apply (16 live rows per user, 128 per company).

## How each future consumer reuses it (not implemented here)

- RME3: expose a dynamic entity's `select`/`selection_*` through the same `native-selections` lifecycle and add the module key to `SELECTION_READS`; the binding and quotas need no change.
- Bulk operations: a bulk action receives a `selectionId`, calls `selections.batch/validate` at prepare AND at execute (as `records.update` does for MCP), and records its receipt with the same binding.
- Multi-step execution: each step carries the binding of the conversation; `operation_plan_*` already stores plans in this store. Steps must re-authorize at execution; a step never inherits permissions from the plan.
- Business reconciliation: `source`/`reconcile`/`result_*` read and write rows in the same store; they stay out of MirAI until Document Intelligence adds its own allowlist entry.

## Rules for adding a module

1. Add its read operations to `SELECTION_READS` (an explicit allowlist, never a pattern).
2. Writes stay in the proposal flow: prepare changes nothing, a human confirms, the confirm path re-reads permissions and the capability policy.
3. Record a lab control for owner, company, conversation, revocation and expiry before enabling.
