// Key of a new automation from its name. Kept apart from automationStarters so the designer does not load @runly/core for it.
export function keyFromName(name, taken = new Set()) {
  const base = String(name ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36);
  const root = !base ? "automatizacion" : /^[a-z]/.test(base) && base.length >= 2 ? base : `a_${base}`;
  let key = root;
  for (let index = 2; taken.has(key); index += 1) key = `${root}_${index}`;
  return key;
}
