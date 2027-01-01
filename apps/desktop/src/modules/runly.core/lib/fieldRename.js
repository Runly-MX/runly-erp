// Module Builder — rename a field key everywhere the definition refers to it.
// The field keeps its fieldId, so publishing renames the column and keeps its
// data (spec 2026-10-03-rme3-module-platform-v2 §10.6). References live in
// the entity layout (placements, visibility rules, hero, KPIs), views of the
// entity (records, Kanban), dashboard widgets reading the entity, connections,
// public links and relation fields of other entities (labelField).

// Properties whose string value is a field key, and arrays of field keys.
const REF_PROPS = new Set(["field", "titleField", "subtitleField", "statusField", "imageField", "groupBy", "aggregateField", "labelField", "linkField", "targetField", "sortField", "dateField", "primaryField", "counters", "start", "end"]);
const REF_ARRAYS = new Set(["fields", "subtitleFields", "formFields", "columns", "searchFields", "filterFields", "facts", "filters"]);

import { renameInSource } from "./formulaHelpers.js";

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;
const RESERVED = new Set(["id", "company_id", "enabled", "created_at", "updated_at"]);

export function validateFieldKey(key, entity, currentKey) {
  if (!IDENTIFIER.test(key ?? "")) return "Usa minúsculas, números y guion bajo; empieza con una letra.";
  if (RESERVED.has(key)) return "Esa clave está reservada.";
  if (key !== currentKey && (entity?.fields ?? []).some((field) => field.key === key)) return "Ya existe un campo con esa clave.";
  return "";
}

function renameRefs(node, from, to) {
  if (Array.isArray(node)) return node.map((item) => renameRefs(item, from, to));
  if (!node || typeof node !== "object") return node;
  const next = {};
  for (const [prop, value] of Object.entries(node)) {
    if (prop === "fieldRules" && value && typeof value === "object") {
      next[prop] = Object.fromEntries(Object.entries(value).map(([key, rule]) => [key === from ? to : key, renameRefs(rule, from, to)]));
    } else if (REF_PROPS.has(prop) && value === from) {
      next[prop] = to;
    } else if (REF_ARRAYS.has(prop) && Array.isArray(value)) {
      next[prop] = value.map((item) => (item === from ? to : renameRefs(item, from, to)));
    } else {
      next[prop] = renameRefs(value, from, to);
    }
  }
  return next;
}

const viewEntity = (view) => view.entity ?? view.schema?.entity;

// Formulas, validation rules and unique constraints name fields in text/keys: keep them pointing at
// the renamed field. Derived trees are dropped so the server re-derives them from the new text.
function renameComputed(entity, from, to) {
  return {
    ...entity,
    fields: entity.fields.map((field) => (field.type === "formula" ? { ...field, expression: renameInSource(field.expression, from, to), formula: undefined } : field)),
    ...(entity.checks ? { checks: entity.checks.map((check) => ({ ...check, expression: renameInSource(check.expression, from, to), tree: undefined })) } : {}),
    ...(entity.uniques ? { uniques: entity.uniques.map((unique) => ({ ...unique, fields: unique.fields.map((key) => (key === from ? to : key)) })) } : {}),
  };
}

const renameTemplate = (text, from, to) => (typeof text === "string" ? text.replace(/\{\{([^}]*)\}\}/g, (_, source) => `{{${renameInSource(source, from, to)}}}`) : text);
const renameKeys = (set, from, to) => (set ? Object.fromEntries(Object.entries(set).map(([key, value]) => [key === from ? to : key, value])) : set);

// Actions read the record's fields in conditions, values, messages and steps (also keys of the fields they write).
function renameActions(entity, entityKey, from, to) {
  if (!entity.actions?.length) return entity;
  const own = entity.key === entityKey;
  return {
    ...entity,
    actions: entity.actions.map((action) => ({
      ...action,
      ...(own ? {
        visibleWhen: renameInSource(action.visibleWhen, from, to), enabledWhen: renameInSource(action.enabledWhen, from, to),
        disabledReason: renameTemplate(action.disabledReason, from, to), success: renameTemplate(action.success, from, to), failure: renameTemplate(action.failure, from, to),
        ...(action.confirm ? { confirm: { ...action.confirm, title: renameTemplate(action.confirm.title, from, to), message: renameTemplate(action.confirm.message, from, to) } } : {}),
        params: (action.params ?? []).map((param) => ({ ...param, ...(param.default ? { default: renameInSource(param.default, from, to) } : {}) })),
      } : {}),
      steps: (action.steps ?? []).map((step) => {
        const writesOwn = own && ["update", "transition"].includes(step.op);
        const writesTarget = step.op === "create" && step.entity === entityKey;
        const next = { ...step };
        if (own && next.when) next.when = renameInSource(next.when, from, to);
        if (own && next.set) next.set = Object.fromEntries(Object.entries(renameKeys(next.set, writesOwn ? from : null, to)).map(([key, value]) => [key, renameInSource(value, from, to)]));
        if (writesTarget && next.set) next.set = renameKeys(next.set, from, to);
        if (own && step.op === "transition" && step.field === from) next.field = to;
        if (own && step.op === "message") next.text = renameTemplate(step.text, from, to);
        return next;
      }),
    })),
  };
}

// Rollups of other entities that read this entity's relation or source field.
function renameRollups(entity, entityKey, from, to) {
  return {
    ...entity,
    fields: entity.fields.map((field) => (field.type === "rollup" && field.rollup?.entity === entityKey
      ? { ...field, rollup: { ...field.rollup, ...(field.rollup.field === from ? { field: to } : {}), ...(field.rollup.source === from ? { source: to } : {}) } }
      : field)),
  };
}

export function renameField(definition, entityKey, from, to) {
  if (from === to) return definition;
  const entities = definition.entities.map((entity) => {
    if (entity.key === entityKey) {
      return renameActions(renameComputed({
        ...entity,
        fields: entity.fields.map((field) => (field.key === from ? { ...field, key: to } : field)),
        ...(entity.layout ? { layout: renameRefs(entity.layout, from, to) } : {}),
        ...(entity.list ? { list: renameRefs(entity.list, from, to) } : {}),
      }, from, to), entityKey, from, to);
    }
    // Relation fields of other entities that display this field.
    return renameActions(renameRollups({
      ...entity,
      fields: entity.fields.map((field) => (field.targetEntity === entityKey && field.labelField === from ? { ...field, labelField: to } : field)),
    }, entityKey, from, to), entityKey, from, to);
  });
  const views = (definition.views ?? []).map((view) => {
    if (viewEntity(view) === entityKey) return renameRefs(view, from, to);
    if (view.kind === "DASHBOARD") {
      const rename = (widgets) => (widgets ?? []).map((widget) => (widget.source?.entity === entityKey ? renameRefs(widget, from, to) : widget));
      return view.schema ? { ...view, schema: { ...view.schema, widgets: rename(view.schema.widgets) } } : { ...view, widgets: rename(view.widgets) };
    }
    return view;
  });
  const next = { ...definition, entities, views };
  if (definition.connections) {
    next.connections = definition.connections.map((connection) => (connection.entity === entityKey ? renameRefs(connection, from, to) : connection));
  }
  if (definition.publicLinks) {
    next.publicLinks = definition.publicLinks.map((link) => {
      const own = link.entity === entityKey ? { ...link, fields: (link.fields ?? []).map((key) => (key === from ? to : key)) } : link;
      if (link.targetEntity !== entityKey) return own;
      return {
        ...own,
        formFields: (own.formFields ?? []).map((key) => (key === from ? to : key)),
        ...(own.linkField === from ? { linkField: to } : {}),
      };
    });
  }
  return next;
}

// A published field can be renamed with its data only once its fieldId is
// part of the published definition (every publish assigns missing ids).
export function canRenameKeepingData(field, publishedDefinition, entityKey) {
  if (!field?.fieldId) return false;
  const published = publishedDefinition?.entities?.find((entity) => entity.key === entityKey)?.fields ?? [];
  return published.some((item) => item.fieldId === field.fieldId);
}
