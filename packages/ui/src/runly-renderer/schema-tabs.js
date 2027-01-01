// Tabs for RunlyForm / RunlyDetail. Blueprints keep a flat `schema.sections`
// list (so every consumer of sections keeps working); a section joins a tab
// through `section.tab`, and `schema.tabs` lists the tabs in order. Tabs only
// render with 2+ entries; sections without a known tab fall into the first.

export function resolveSchemaTabs(schema) {
  const tabs = (Array.isArray(schema?.tabs) ? schema.tabs : [])
    .filter((tab) => tab && typeof tab.key === "string" && tab.key.trim())
    .map((tab) => ({
      key: tab.key.trim(),
      label: String(tab.label ?? tab.key).trim() || tab.key,
      ...(tab.visibleWhen ? { visibleWhen: tab.visibleWhen } : {}),
    }));
  return tabs.length > 1 ? tabs : [];
}

export function tabOfSection(section, tabs) {
  if (!tabs?.length) return null;
  return tabs.some((tab) => tab.key === section?.tab) ? section.tab : tabs[0].key;
}

export function tabsWithErrors(sections, tabs, errors) {
  const failing = new Set();
  if (!tabs?.length || !errors) return failing;
  const errorNames = new Set(Object.keys(errors));
  for (const section of sections ?? []) {
    if ((section.fields ?? []).some((name) => errorNames.has(name))) failing.add(tabOfSection(section, tabs));
  }
  return failing;
}

export function firstTabWithError(sections, tabs, errors) {
  const failing = tabsWithErrors(sections, tabs, errors);
  return tabs?.find((tab) => failing.has(tab.key))?.key ?? null;
}

const RECORD_TABS = [
  { key: "summary", label: "Resumen" },
  { key: "logbook", label: "Bitácora" },
  { key: "files", label: "Fotos y archivos" },
  { key: "activity", label: "Actividad" },
  { key: "related", label: "Relacionados" },
];

function recordTabOfSection(section) {
  if (RECORD_TABS.some((tab) => tab.key === section?.tab)) return section.tab;
  const type = section?.type;
  if (type === "attachments" || type === "documents") return "files";
  if (type === "audit") return "activity";
  if (
    type === "component" &&
    (["history", "activity", "comments"].includes(section.id) || ["History", "MessageSquare"].includes(section.icon))
  ) {
    return "activity";
  }
  return type === "relation-list" ? "related" : "summary";
}

// Tabs of a record page: declared `schema.tabs` win; otherwise a hero record
// groups its sections by kind (`schema.recordTabs: false` opts out).
export function resolveRecordTabs(schema, sections, { hasRelatedExtra = false, hasActivityExtra = false } = {}) {
  const declared = resolveSchemaTabs(schema);
  if (declared.length) return { tabs: declared, derived: false, tabOf: (section) => tabOfSection(section, declared) };
  const none = { tabs: [], derived: false, tabOf: () => null };
  if (!schema?.hero || schema.recordTabs === false) return none;
  const used = new Set((sections ?? []).map(recordTabOfSection));
  if (hasRelatedExtra) used.add("related");
  if (hasActivityExtra) used.add("activity");
  const tabs = RECORD_TABS.filter((tab) => used.has(tab.key));
  return tabs.length > 1 ? { tabs, derived: true, tabOf: recordTabOfSection } : none;
}
