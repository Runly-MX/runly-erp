// apps/api/src/routes/chat/mirai-tool-loop.js
//
// The tool-calling loop shared by MirAI's direct turn and private panel.
// Stops one iteration early: a last model round could only request tools
// whose output no later iteration could act on. `getTools` is re-evaluated
// every round so `use_module` can widen the toolset mid-turn.
import { stopDiagnostic, stopText } from '../../services/ai/ai-stop.js';
import { noteToolData } from '../../services/ai/context-admission.js';

export async function runMiraiToolLoop({
  callModel, getTools, runTool, messages, ctx, toolLog, clampToolResult,
  maxIterations, tooManyStepsText, emptyText, signal = null,
}) {
  for (let iter = 0; iter < maxIterations; iter += 1) {
    const iterations = iter + 1;
    if (iter === maxIterations - 1) {
      const stop = stopDiagnostic('tool_round_limit', { stage: 'tools', origin: 'execution', round: iterations,
        partialResultsAvailable: Boolean(ctx.recordLinks?.length || ctx.resultBlocks?.length) });
      if (ctx.operation) ctx.operation.stop = stop;
      return { text: ctx.operation ? stopText(stop) : tooManyStepsText, iterations, stopReason: 'tool_round_limit' };
    }
    // Cancelled between rounds: no further model call and no further tool runs.
    if (signal?.aborted) return { text: "", iterations, cancelled: true };
    const msg = await callModel(messages, getTools());
    const toolCalls = msg?.tool_calls ?? [];
    if (!toolCalls.length) {
      const answer = String(msg?.content ?? "").trim();
      // A non-tool response with no content is a failed turn, not an answer.
      if (!answer) {
        toolLog.push({ error: "respuesta vacia de Groq" });
        if (ctx.operation && (!ctx.operation.stop || ctx.operation.stop.stopReason === 'completed')) ctx.operation.stop = stopDiagnostic('invalid_response', { origin: 'provider', stage: 'chat' });
      }
      return { text: answer || emptyText, iterations, stopReason: ctx.operation?.stop?.stopReason ?? 'completed' };
    }
    messages.push({ role: "assistant", content: msg.content ?? "", tool_calls: toolCalls });
    for (const call of toolCalls) {
      if (signal?.aborted) return { text: "", iterations, cancelled: true };
      const name = call.function?.name;
      let args = {};
      try { args = JSON.parse(call.function?.arguments || "{}"); } catch { args = {}; }
      const t0 = Date.now();
      noteToolData(ctx.operation, name, args);
      let result;
      try {
        result = await runTool(name, args, ctx);
      } catch (err) {
        result = { error: `La herramienta fallo: ${String(err?.message ?? err).slice(0, 160)}` };
      }
      toolLog.push({
        name, ms: Date.now() - t0, ok: !result?.error,
        // CX15: the run audit keeps no search text (it can carry names, folios or other private words): only its size.
        ...(name === "web_search" ? { queryChars: String(args?.query ?? "").length } : {}),
      });
      messages.push({ role: "tool", tool_call_id: call.id, content: clampToolResult(result) });
    }
  }
  return { text: tooManyStepsText, iterations: maxIterations };
}
