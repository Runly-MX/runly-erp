// The shape of answer a question asks for, read from its words (no model): "cuántas laptops tenemos" wants a number,
// not the list of laptops. Shared by the Home composer and the API (MirAI's show_query_result follows it).
// -> 'photos' | 'report' | 'distribution' | 'group' | 'compare' | 'count' | 'where' | 'list' | null
// First rule that matches wins: "cuántos por marca" is a grouping before it is a count.
const RULES = [
  ["photos", /\b(?:fotos?|fotograf[ií]as?|im[aá]genes)\b/i],
  ["report", /\b(?:informe|reporte)\b/i],
  ["distribution", /\b(?:distribuci[oó]n|gr[aá]fica|proporci[oó]n)\b/i],
  ["group", /\bcu[aá]nt[oa]s?\b.*\bpor\s+[a-záéíóúñ]+/i],
  ["compare", /\b(?:compar[ae]|comparativ[oa]|versus|vs)\b/i],
  ["count", /\b(?:cu[aá]nt[oa]s?|n[uú]mero\s+de|cantidad\s+de|total\s+de)\b/i],
  ["where", /\bd[oó]nde\b/i],
  ["list", /\b(?:cu[aá]les|lista|listado|mu[eé]strame|ens[eé][ñn]ame)\b/i],
];

export function answerIntent(text) {
  const t = String(text ?? "").slice(0, 400);
  return RULES.find(([, re]) => re.test(t))?.[0] ?? null;
}
