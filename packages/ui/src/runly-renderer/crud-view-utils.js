// Pure helpers of RunlyCrudView.
export function joinUrl(baseUrl, apiPath) {
  const base = String(baseUrl ?? "")
    .trim()
    .replace(/\/+$/, "");
  const path = String(apiPath ?? "").trim();
  if (!path.startsWith("/")) return `${base}/${path}`;
  return `${base}${path}`;
}

export function getApiPath(blueprint) {
  const schema = blueprint?.schema ?? {};
  return typeof schema.apiPath === "string" ? schema.apiPath.trim() : "";
}

export function resolveIdFromRow(row) {
  if (!row || typeof row !== "object") return null;
  return row.id ?? row.recordId ?? row.uuid ?? row.ID ?? null;
}

export function replacePathTokens(pathTemplate, tokenMap) {
  let path = String(pathTemplate ?? "");
  for (const [key, value] of Object.entries(tokenMap ?? {})) {
    const safeValue = encodeURIComponent(String(value ?? ""));
    path = path.replace(new RegExp(`:${key}\\b`, "g"), safeValue);
  }
  return path;
}

export function isActionVisible(action, record) {
  const rule = action?.visibleWhen;
  if (!rule || !record || typeof record !== "object") return true;
  const fieldName = String(rule.field ?? "").trim();
  if (!fieldName) return true;
  const value = record[fieldName];
  if (Object.prototype.hasOwnProperty.call(rule, "equals")) {
    return value === rule.equals;
  }
  if (Object.prototype.hasOwnProperty.call(rule, "notEquals")) {
    return value !== rule.notEquals;
  }
  if (Array.isArray(rule.in)) {
    return rule.in.includes(value);
  }
  return true;
}
