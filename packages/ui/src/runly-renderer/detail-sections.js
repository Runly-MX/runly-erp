// Blueprint section/field normalization for RunlyDetail.
import { normalizeSpanishLabel } from "./renderer-adapters.js";
import { normalizeComponentSection, normalizeSectionColumn } from "./detail-presentation.js";

function normalizeField(fieldLike) {
  if (!fieldLike || typeof fieldLike !== "object") return null;
  const name = fieldLike.name ?? fieldLike.key ?? fieldLike.field ?? null;
  if (!name) return null;
  return {
    name: String(name),
    label: normalizeSpanishLabel(fieldLike.label ?? String(name)),
    type: fieldLike.type ?? "text",
    icon:
      typeof fieldLike.icon === "string" && fieldLike.icon.trim()
        ? fieldLike.icon.trim()
        : null,
    options: Array.isArray(fieldLike.options) ? fieldLike.options : null,
    visibleWhen: fieldLike.visibleWhen ?? null,
    hiddenWhen: fieldLike.hiddenWhen ?? null,
    accept: fieldLike.accept ?? null,
    signedUrlPath: fieldLike.signedUrlPath ?? null,
    urlField: fieldLike.urlField ?? null,
    emptyLabel: typeof fieldLike.emptyLabel === "string" ? fieldLike.emptyLabel : null,
    // { param, valueField? }: shows a magnifier that calls onFilterByValue.
    filterBy: fieldLike.filterBy && typeof fieldLike.filterBy.param === "string" ? fieldLike.filterBy : null,
  };
}

function normalizeSectionField(item) {
  if (typeof item === "string") {
    const key = String(item).trim();
    if (!key) return null;
    // No default type: let normalizeSections preserve the existing type from fieldMap
    // (e.g. "markdown" from the form blueprint) instead of overwriting with "text".
    return {
      name: key,
      field: { name: key, label: key, icon: null },
    };
  }
  const normalized = normalizeField(item);
  if (!normalized) return null;
  return { name: normalized.name, field: normalized };
}

export function normalizeFieldMap(fields) {
  const map = new Map();
  for (const entry of Array.isArray(fields) ? fields : []) {
    const normalized = normalizeField(entry);
    if (!normalized) continue;
    map.set(normalized.name, normalized);
  }
  return map;
}

function normalizeRelationCardConfig(config, sectionTitle) {
  if (!config || typeof config !== "object") return null;
  const subtitleFields = (
    Array.isArray(config.subtitleFields) ? config.subtitleFields : []
  )
    .map((field) => (typeof field === "string" ? field.trim() : ""))
    .filter(Boolean);

  const subtitleTypes = Array.isArray(config.subtitleTypes)
    ? config.subtitleTypes.map((t) => (typeof t === "string" ? t.trim() : ""))
    : [];

  const contactActions = (
    Array.isArray(config.contactActions) ? config.contactActions : []
  )
    .map((action) =>
      action && typeof action === "object" && typeof action.field === "string" && action.field.trim()
        ? {
            type: typeof action.type === "string" ? action.type.trim() : null,
            field: action.field.trim(),
            label: typeof action.label === "string" ? action.label.trim() : null,
          }
        : null,
    )
    .filter(Boolean);

  return {
    idField:
      typeof config.idField === "string" && config.idField.trim()
        ? config.idField.trim()
        : null,
    titleField:
      typeof config.titleField === "string" && config.titleField.trim()
        ? config.titleField.trim()
        : null,
    subtitleFields,
    subtitleTypes,
    fallbackTitle: normalizeSpanishLabel(
      config.fallbackTitle ??
        `No hay ${sectionTitle?.toLowerCase() ?? "relación"}.`,
    ),
    hrefTemplate:
      typeof config.hrefTemplate === "string" && config.hrefTemplate.trim()
        ? config.hrefTemplate.trim()
        : null,
    icon:
      typeof config.icon === "string" && config.icon.trim()
        ? config.icon.trim()
        : null,
    avatarField:
      typeof config.avatarField === "string" && config.avatarField.trim()
        ? config.avatarField.trim()
        : null,
    // 'user': resolve via /identity/users/:id/avatar/signed-url (idField's
    // value) instead of the generic files route avatarField would use.
    avatarKind:
      typeof config.avatarKind === "string" && config.avatarKind.trim()
        ? config.avatarKind.trim()
        : null,
    contactActions,
  };
}

function normalizeRelationListConfig(config) {
  if (!config || typeof config !== "object") return null;
  const subtitleFields = (
    Array.isArray(config.subtitleFields) ? config.subtitleFields : []
  )
    .map((field) => (typeof field === "string" ? field.trim() : ""))
    .filter(Boolean);

  const subtitleLabels = Array.isArray(config.subtitleLabels)
    ? config.subtitleLabels.map((l) => (typeof l === "string" ? l.trim() : ""))
    : [];

  const subtitleTypes = Array.isArray(config.subtitleTypes)
    ? config.subtitleTypes.map((t) => (typeof t === "string" ? t.trim() : ""))
    : [];

  return {
    apiPath:
      typeof config.apiPath === "string" && config.apiPath.trim()
        ? config.apiPath.trim()
        : null,
    idField:
      typeof config.idField === "string" && config.idField.trim()
        ? config.idField.trim()
        : "id",
    titleField:
      typeof config.titleField === "string" && config.titleField.trim()
        ? config.titleField.trim()
        : null,
    subtitleFields,
    subtitleLabels,
    subtitleTypes,
    hrefTemplate:
      typeof config.hrefTemplate === "string" && config.hrefTemplate.trim()
        ? config.hrefTemplate.trim()
        : null,
    icon:
      typeof config.icon === "string" && config.icon.trim()
        ? config.icon.trim()
        : null,
    emptyMessage: normalizeSpanishLabel(
      config.emptyMessage ?? "No hay registros relacionados.",
    ),
  };
}

export function normalizeSections(schema, fieldMap) {
  let rawSections = Array.isArray(schema?.sections) ? schema.sections : [];

  // When no sections are defined (e.g. a TABLE blueprint used as detail fallback),
  // auto-generate a flat section from the `columns` definition so the detail renders
  // something meaningful instead of showing the "Detalle sin secciones" warning.
  if (
    rawSections.length === 0 &&
    Array.isArray(schema?.columns) &&
    schema.columns.length > 0
  ) {
    rawSections = [
      {
        fields: schema.columns
          .filter((col) => col.field && !col.hidden)
          .map((col) => ({
            name: col.field,
            label: col.label ?? col.field,
            type: col.type ?? "text",
          })),
      },
    ];
  }

  return rawSections
    .map((entry, sectionIndex) => {
      if (!entry || typeof entry !== "object") return null;
      const sectionType =
        typeof entry.type === "string" && entry.type.trim()
          ? entry.type.trim().toLowerCase()
          : "fields";

      const sectionTitle =
        (entry.title ?? entry.label)
          ? normalizeSpanishLabel(entry.title ?? entry.label)
          : null;

      const sectionIcon =
        typeof entry.icon === "string" && entry.icon.trim()
          ? entry.icon.trim()
          : null;

      if (sectionType === "documents" || sectionType === "attachments") {
        const attachmentsConfig =
          sectionType === "attachments"
            ? (entry.attachments ?? null)
            : (entry.documents ?? null);
        return {
          id: entry.id ?? entry.key ?? `section-${sectionIndex}`,
          title: sectionTitle,
          type: "attachments",
          icon: sectionIcon,
          column: normalizeSectionColumn(entry.column),
          attachments: attachmentsConfig,
        };
      }

      if (sectionType === "relation-card") {
        return {
          id: entry.id ?? entry.key ?? `section-${sectionIndex}`,
          title: sectionTitle,
          type: "relation-card",
          icon: sectionIcon,
          column: normalizeSectionColumn(entry.column),
          relationCard: normalizeRelationCardConfig(
            entry.relationCard,
            sectionTitle,
          ),
        };
      }

      if (sectionType === "relation-list") {
        return {
          id: entry.id ?? entry.key ?? `section-${sectionIndex}`,
          title: sectionTitle,
          type: "relation-list",
          icon: sectionIcon,
          column: normalizeSectionColumn(entry.column),
          relationList: normalizeRelationListConfig(entry.relationList),
        };
      }

      if (sectionType === "component") {
        return normalizeComponentSection(entry, sectionIndex, sectionTitle, sectionIcon);
      }

      // Built-in audit trail of the record (spec 2026-10-03-audit-trail-design).
      if (sectionType === "audit") {
        return {
          id: entry.id ?? entry.key ?? `section-${sectionIndex}`,
          title: sectionTitle ?? "Historial de cambios",
          type: "audit",
          icon: sectionIcon ?? "History",
          column: normalizeSectionColumn(entry.column),
          audit: { entityType: entry.audit?.entityType ?? null },
        };
      }

      const fieldDefs = (Array.isArray(entry.fields) ? entry.fields : [])
        .map((item) => normalizeSectionField(item))
        .filter(Boolean);

      const fieldNames = [];
      for (const fieldDef of fieldDefs) {
        const name = fieldDef.name;
        if (!fieldMap.has(name)) {
          fieldMap.set(name, fieldDef.field);
        } else {
          const existing = fieldMap.get(name);
          fieldMap.set(name, {
            ...existing,
            label: fieldDef.field.label ?? existing?.label ?? name,
            type: fieldDef.field.type ?? existing?.type ?? "text",
            icon: fieldDef.field.icon ?? existing?.icon ?? null,
            options: fieldDef.field.options ?? existing?.options ?? null,
            accept: fieldDef.field.accept ?? existing?.accept ?? null,
            signedUrlPath: fieldDef.field.signedUrlPath ?? existing?.signedUrlPath ?? null,
            urlField: fieldDef.field.urlField ?? existing?.urlField ?? null,
            filterBy: fieldDef.field.filterBy ?? existing?.filterBy ?? null,
            emptyLabel: fieldDef.field.emptyLabel ?? existing?.emptyLabel ?? null,
          });
        }
        if (!fieldNames.includes(name)) fieldNames.push(name);
      }

      return {
        id: entry.id ?? entry.key ?? `section-${sectionIndex}`,
        title: sectionTitle,
        type: "fields",
        icon: sectionIcon,
        column: normalizeSectionColumn(entry.column),
        fields: fieldNames,
      };
    })
    .map((section, i) => {
      if (!section) return null;
      const withTab = {
        ...section,
        ...(typeof rawSections[i]?.tab === "string" ? { tab: rawSections[i].tab } : {}),
        ...(rawSections[i]?.visibleWhen ? { visibleWhen: rawSections[i].visibleWhen } : {}),
        ...(typeof rawSections[i]?.mobileAfter === "string" ? { mobileAfter: rawSections[i].mobileAfter } : {}),
      };
      return withCollapseConfig(withTab, rawSections[i]);
    })
    .filter(Boolean);
}

// Optional per-section collapse: `collapsible: true` renders a toggle header;
// `defaultCollapsed` is true | false | "mobile" (collapsed only below lg).
function withCollapseConfig(section, entry) {
  const dc = entry?.defaultCollapsed;
  const collapsible = entry?.collapsible === true || dc === true || dc === "mobile";
  if (!collapsible) return section;
  return {
    ...section,
    collapsible: true,
    defaultCollapsed: dc === "mobile" ? "mobile" : dc === true,
  };
}
