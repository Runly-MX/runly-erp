// Money for AI accounting (MirAI 2.0 Block D): integers only, never floats as the source of truth.
//   prices: pico-USD per token (1e-12 USD) — numerically equal to micro-USD per million tokens
//   costs:  micro-USD (1e-6 USD), BigInt in JS and bigint in SQL
const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

// Exact decimal -> integer units at `scale` decimals, rounding any extra digits UP (never under-count a cost).
function decimalToUnits(value, scale) {
  if (typeof value === "bigint") return value;
  let s = typeof value === "number" ? (Number.isFinite(value) && value >= 0 ? value.toFixed(15) : null) : String(value ?? "").trim();
  // Exponent notation ("6e-8", what JSON serializers emit for tiny per-token prices): expand, then parse as usual.
  if (s && /^\d+(\.\d+)?e[-+]?\d+$/i.test(s)) s = Number(s).toFixed(20);
  const m = s ? DECIMAL.exec(s) : null;
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(scale, "0");
  let units = BigInt(m[1]) * 10n ** BigInt(scale) + BigInt(frac.slice(0, scale) || "0");
  if (/[1-9]/.test(frac.slice(scale))) units += 1n;
  return units;
}

export const decimalToMicro = (value) => decimalToUnits(value, 6);
export const usdToMicro = decimalToMicro;
// "0.10" USD per million tokens -> 100000 pico-USD per token.
export const perMillionToPico = decimalToMicro;
// "0.0000001" USD per token (gateway catalogs) -> pico-USD per token.
export const perTokenToPico = (value) => decimalToUnits(value, 12);

// tokens x pico-USD/token -> micro-USD, rounded up.
export function costMicro(tokens, picoPerToken) {
  if (tokens == null || picoPerToken == null) return null;
  const pico = BigInt(Math.max(0, Math.ceil(Number(tokens)))) * BigInt(picoPerToken);
  return (pico + 999_999n) / 1_000_000n;
}

export function microToUsd(micro) {
  if (micro == null) return null;
  const v = BigInt(micro);
  const sign = v < 0n ? "-" : "";
  const abs = v < 0n ? -v : v;
  return `${sign}${abs / 1_000_000n}.${String(abs % 1_000_000n).padStart(6, "0")}`;
}

export const sumMicro = (list) => list.reduce((n, v) => n + BigInt(v ?? 0), 0n);
