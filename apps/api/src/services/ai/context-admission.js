import { estimateRequest, normalizeUsage } from './ai-usage.js';
import { AiStopError, reasonOf, stopDiagnostic } from './ai-stop.js';

const valid = v => Number.isSafeInteger(v) && v >= 0;
export const DATA_CLASSES = ['documents', 'financial', 'images', 'transcripts'];
export function noteHistoryData(operation, rows) {
  if (!operation) return;
  operation.dataClasses ??= new Set();
  if (rows.some(row => !row.restricted && !(row.sources?.length))) operation.unknownHistory = true;
  for (const row of rows) if (!row.restricted) for (const source of row.sources ?? []) {
    for (const value of source.dataClasses ?? []) if (DATA_CLASSES.includes(value)) operation.dataClasses.add(value);
    if (/^runly\.(pfm|ledger|purchases)$/.test(source.m ?? '')) operation.dataClasses.add('financial');
  }
}
export function noteToolData(operation, name, args) {
  if (!operation) return;
  const classes = (operation.dataClasses ??= new Set());
  if (/^(read_home_document|read_attachment|describe_image)$/.test(name)) classes.add('documents');
  if (/transcript/.test(name)) classes.add('transcripts');
  if (/^(pfm_|ledger_|purchases_)/.test(name) || /^runly\.(pfm|ledger|purchases)$/.test(args?.moduleKey ?? args?.plan?.module ?? '')) classes.add('financial');
}
// Pure, model-selection independent. A larger candidate never bypasses administrative limits.
export function evaluateAdmission({ estimatedInputTokens, reservedOutputTokens = 0, requestInputLimit = null,
  operationInputLimit = null, operationInputUsed = 0, outputLimit = null, candidate = null,
  needs = {}, policyAllowed = true, cancelled = false, task, round } = {}) {
  const fields = { estimatedInputTokens, reservedOutputTokens, operationInputUsed, task, round,
    operationInputRemaining: operationInputLimit == null ? undefined : Math.max(0, operationInputLimit - operationInputUsed),
    stage: 'admission', origin: 'admission' };
  const reject = (reason, limit, required) => ({ admitted: false, ...stopDiagnostic(reason, { ...fields, applicableLimit: limit,
    reductionNeededTokens: valid(required) && valid(limit) ? Math.max(0, required - limit) : undefined }),
    modelCapacityKnown: candidate?.contextMax != null });
  if (cancelled) return reject('cancelled');
  if (!policyAllowed) return reject('privacy_restricted');
  if (![estimatedInputTokens, reservedOutputTokens, operationInputUsed].every(valid)
    || [requestInputLimit, operationInputLimit, outputLimit, candidate?.contextMax, candidate?.outputMax].some(v => v != null && !valid(v))) return reject('configuration_error');
  if (requestInputLimit != null && estimatedInputTokens > requestInputLimit) return reject('request_input', requestInputLimit, estimatedInputTokens);
  if (operationInputLimit != null && estimatedInputTokens + operationInputUsed > operationInputLimit) return reject('operation_input', operationInputLimit, estimatedInputTokens + operationInputUsed);
  if (outputLimit != null && reservedOutputTokens > outputLimit) return reject('output_limit', outputLimit, reservedOutputTokens);
  if (Object.entries(needs).some(([k,v]) => v && candidate?.[k] === false)) return reject('unsupported_capability');
  if (candidate?.outputMax != null && reservedOutputTokens > candidate.outputMax) return reject('output_limit', candidate.outputMax, reservedOutputTokens);
  if (candidate?.contextMax != null && estimatedInputTokens + reservedOutputTokens > candidate.contextMax) return reject('context_window', candidate.contextMax, estimatedInputTokens + reservedOutputTokens);
  return { admitted: true, ...stopDiagnostic('completed', fields), modelCapacityKnown: candidate?.contextMax != null };
}

// One technical ledger per monetary operation, not one per task/router/provider. No payload is retained.
export function createTokenBudget({ requestInputLimit = null, operationInputLimit = null, outputLimit = null, profile = null } = {}) {
  let used = 0, pending = 0, sequence = 0, dispatched = 0;
  const entries = [];
  const preview = (request, extra = {}) => evaluateAdmission({ ...request, requestInputLimit, operationInputLimit, outputLimit,
    operationInputUsed: used + pending, ...extra });
  return {
    profile, get spent() { return used; }, get rounds() { return dispatched; }, limit: operationInputLimit, inputLimit: requestInputLimit,
    preview,
    begin(request, extra = {}) {
      const decision = preview(request, extra);
      const entry = { id: ++sequence, task: decision.task ?? null, stage: decision.task === 'mirai_classify' ? 'classification' : /vision$/.test(decision.task ?? '') ? 'vision' : 'chat',
        state: decision.admitted ? 'reserved' : 'rejected', estimatedInputTokens: valid(request.estimatedInputTokens) ? request.estimatedInputTokens : null,
        reservedOutputTokens: valid(request.reservedOutputTokens) ? request.reservedOutputTokens : null, toolCount: valid(request.toolCount) ? request.toolCount : 0,
        sections: Object.fromEntries(['instructions', 'currentAndHistory', 'toolResults', 'toolCalls', 'images', 'tools', 'format']
          .map(k => [k, valid(request.sections?.[k]) ? request.sections[k] : null])), usage: null, usageUnknown: false, decision };
      if (entries.length < 128) entries.push(entry);
      if (!decision.admitted) throw new AiStopError(decision.stopReason, decision);
      pending += request.estimatedInputTokens;
      let sent = false, ended = false;
      return {
        dispatch() { if (sent || ended) return; sent = true; pending -= request.estimatedInputTokens; used += request.estimatedInputTokens; dispatched++; entry.state = 'dispatched'; },
        finish({ usage = null, error = null, cancelled = false, responseKind = null } = {}) {
          if (ended) return; ended = true;
          if (!sent) pending -= request.estimatedInputTokens;
          entry.usage = normalizeUsage(usage); entry.usageUnknown = sent && !entry.usage;
          if (['answer', 'tool_calls'].includes(responseKind)) entry.responseKind = responseKind;
          entry.state = cancelled ? 'cancelled' : error ? 'failed' : !sent ? 'rejected' : entry.usage ? 'completed' : 'usage_unknown';
          entry.stopReason = cancelled ? (reasonOf(error) === 'timeout' ? 'timeout' : 'cancelled') : error ? reasonOf(error) : 'completed';
        },
      };
    },
    // Historical API: admission accounts work immediately. Runtime uses begin/dispatch at the actual transport.
    admit(messages, tools) {
      try { const t = this.begin(estimateRequest({ messages, tools })); t.dispatch(); t.finish(); return true; } catch { return false; }
    },
    report() { return { v: 1, profile, estimated: true, operationInputUsed: used, operationInputReserved: pending,
      operationInputRemaining: operationInputLimit == null ? null : Math.max(0, operationInputLimit - used - pending),
      dispatched, entries: structuredClone(entries), entriesOmitted: Math.max(0, sequence - entries.length) }; },
  };
}

// Exact duplicates only. Never trim text, identifiers, user constraints or tool-call/result pairs.
export function compactRequest({ messages = [], tools = null }) {
  let removedInstructions = 0, removedTools = 0;
  const compacted = messages.filter((m,i) => {
    if (i && m.role === 'system' && messages[i-1].role === 'system' && JSON.stringify(m) === JSON.stringify(messages[i-1])) { removedInstructions++; return false; }
    return true;
  });
  const seen = new Map();
  const kept = tools?.filter(t => {
    const name = t?.function?.name, json = JSON.stringify(t);
    if (!name) return true;
    if (seen.has(name)) {
      if (seen.get(name) !== json) throw new AiStopError('configuration_error');
      removedTools++; return false;
    }
    seen.set(name, json); return true;
  }) ?? null;
  return { messages: compacted, tools: kept, report: { removedInstructions, removedTools,
    recoveredTokens: estimateRequest({ messages, tools }).estimatedInputTokens - estimateRequest({ messages: compacted, tools: kept }).estimatedInputTokens } };
}
