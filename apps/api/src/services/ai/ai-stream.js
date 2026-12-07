// MirAI 2.0 Block E1: the OpenAI-compatible streaming wire format (Groq, Ollama, OpenRouter, Vercel AI Gateway).
// Pure pieces, unit-tested against chunked fixtures: an SSE line parser that survives chunks split anywhere, and an
// accumulator that rebuilds the final message (content, tool calls by index), usage and the gateway payload fields
// accounting reads (id, model, provider, usage). Usage comes in the last chunk (`usage`, Groq also `x_groq.usage`)
// and may be missing: the caller then estimates, as for a non-streaming call without usage.

// feed(text) -> calls onData(payload) for every complete "data:" line; comments (": PROCESSING") and other fields are
// ignored. end() flushes a final line without its newline.
export function createSseParser(onData) {
  let buf = "";
  const line = (raw) => {
    const l = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (l.startsWith("data:")) onData(l.slice(5).trimStart());
  };
  return {
    feed(text) {
      buf += text;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    },
    end() {
      if (buf) line(buf);
      buf = "";
    },
  };
}

export function createStreamAccumulator() {
  let content = "";
  const calls = [];
  let usage = null;
  let id = null;
  let model = null;
  let provider = null;
  let finish = null;
  return {
    // One parsed chunk -> the content text it adds ("" when none).
    add(chunk) {
      id ??= chunk.id ?? null;
      model = chunk.model ?? model;
      provider = chunk.provider ?? provider;
      usage = chunk.usage ?? chunk.x_groq?.usage ?? usage;
      const choice = chunk.choices?.[0];
      if (!choice) return "";
      finish = choice.finish_reason ?? finish;
      const delta = choice.delta ?? {};
      for (const t of delta.tool_calls ?? []) {
        const at = Number.isInteger(t.index) ? t.index : calls.length;
        const c = (calls[at] ??= { id: null, type: "function", function: { name: "", arguments: "" } });
        if (t.id) c.id = t.id;
        if (t.type) c.type = t.type;
        if (t.function?.name) c.function.name += t.function.name;
        if (t.function?.arguments) c.function.arguments += t.function.arguments;
      }
      const text = typeof delta.content === "string" ? delta.content : "";
      content += text;
      return text;
    },
    message() {
      const toolCalls = calls.filter(Boolean);
      return { role: "assistant", content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
    },
    payload() {
      return { id, model, ...(provider ? { provider } : {}), usage, choices: [{ message: this.message(), finish_reason: finish }] };
    },
    get usage() { return usage; },
  };
}

// Hides <think>...</think> blocks from a delta stream (a model that ignores the hidden-reasoning request must not show
// its reasoning while it streams). Tags split across deltas are held back until they can be decided.
export function createThinkFilter(emit) {
  let inside = false;
  let held = "";
  const OPEN = "<think>";
  const CLOSE = "</think>";
  const partialAt = (s, tag) => {
    for (let n = Math.min(tag.length - 1, s.length); n > 0; n -= 1) if (s.endsWith(tag.slice(0, n))) return s.length - n;
    return -1;
  };
  return (text) => {
    let s = held + text;
    held = "";
    let out = "";
    while (s) {
      if (inside) {
        const end = s.indexOf(CLOSE);
        if (end < 0) { const p = partialAt(s, CLOSE); held = p >= 0 ? s.slice(p) : ""; s = ""; break; }
        inside = false;
        s = s.slice(end + CLOSE.length);
      } else {
        const start = s.indexOf(OPEN);
        if (start < 0) {
          const p = partialAt(s, OPEN);
          if (p >= 0) { out += s.slice(0, p); held = s.slice(p); } else out += s;
          break;
        }
        out += s.slice(0, start);
        inside = true;
        s = s.slice(start + OPEN.length);
      }
    }
    if (out) emit(out);
  };
}
