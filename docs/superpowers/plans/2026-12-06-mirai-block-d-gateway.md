# MirAI 2.0 Block D — plan

Spec: `docs/superpowers/specs/2026-12-06-mirai-block-d-gateway-design.md`. One commit per step, targeted tests each.

1. **D1+D2 adapter and catalog**: `services/ai/gateway/{gateway-variants,model-catalog,money}.js`; `ai-client.js`
   (extraBody/extraHeaders/redirect, id/provider in result, failure classes, `sent`). Unit tests: body per variant,
   cost parsing, error classes, catalog selection, money rounding.
2. **D4 budget core**: migration `20270204000000_ai_gateway_budget` (`ai_spend`, `ai_credential`, RLS lockdown);
   `services/ai/budget.js` (reserve/charge/settle/sweep/reconcile, advisory lock). Unit tests with a fake db for the
   arithmetic; atomicity proven in the disposable-stack E2E.
3. **D3+D6 runtime**: `ai-settings.js` (Zod), `ai-credentials.js` (vault), `ai-runtime.js` (settings cache,
   availability, route plan, privacy), `ai-router.js` (plan + fallback + budget), task profiles (data class,
   capabilities, gatewayPreferred), availability helper replacing `GROQ_API_KEY` checks in MirAI, help, builder,
   transcripts, ledger import. Unit tests: profiles, privacy, fallback, exhaustion, legacy behaviour unchanged.
4. **D5+D6 API**: `routes/ai-admin-routes.js` (settings, credentials, test, catalog refresh, usage); worker ticks
   (sweep + reconcile + catalog). SDK domain `ai`.
5. **UI**: instance settings "MirAI e IA" (simple, advanced, usage). Lint + build.
6. **E2E** `.e2e/mirai-block-d.mjs`: disposable stack, simulated Groq/Ollama/OpenRouter/Vercel, installation matrix,
   budget atomicity (concurrent reservations), exhaustion, fallback policy, admin UI screenshots light/dark,
   desktop/phone, no key in API/DOM.
7. **Docs**: closure (`docs/RUNLY_MIRAI_2_BLOCK_D.md`), activation guide, Block E contract, memory.
