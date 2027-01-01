import test from "node:test";
import assert from "node:assert/strict";
import { describeDiagnostic } from "../builderDiagnostics.js";

test("describeDiagnostic: missing entities points to the Datos tab in Spanish", () => {
  const item = describeDiagnostic({ path: "entities", code: "REQUIRED", message: "At least one entity is required." }, { entities: [] });
  assert.equal(item.text, "El módulo necesita al menos una entidad.");
  assert.equal(item.tab, "data");
  assert.equal(item.tabLabel, "Datos");
});

test("describeDiagnostic: locates field problems with the labels the user sees", () => {
  const definition = { entities: [{ key: "visita", label: "Visita", fields: [{ key: "nombre", label: "Nombre" }] }] };
  const item = describeDiagnostic({ path: "entities[0].fields[0].key", code: "DUPLICATE_FIELD_KEY", message: 'Duplicate field key "nombre".' }, definition);
  assert.equal(item.text, "Hay dos campos con la clave «nombre».");
  assert.equal(item.location, "Entidad «Visita» › campo «Nombre»");
});

test("describeDiagnostic: list problems open the Listas section", () => {
  const definition = { entities: [{ key: "visita", label: "Visita", fields: [] }] };
  const item = describeDiagnostic({ path: "entities[0].list.alerts[0].label", code: "REQUIRED", message: "Every alert needs a label." }, definition);
  assert.deepEqual([item.tab, item.location, item.text], ["lists", "Entidad «Visita» › lista", "Falta el texto del aviso."]);
});

test("describeDiagnostic: unknown codes fall back to the compiler message", () => {
  const item = describeDiagnostic({ path: "views[0]", code: "SOMETHING_NEW", message: "Raw message." }, {});
  assert.equal(item.text, "Raw message.");
  assert.equal(item.tab, "views");
});

test("describeDiagnostic: an empty form section is explained in Spanish and located by its entity", () => {
  const definition = { entities: [{ key: "visita", label: "Visita", fields: [{ key: "nombre", label: "Nombre" }] }] };
  const item = describeDiagnostic({ path: "entities[0].layout.tabs[0].sections[1].fields", code: "LAYOUT_EMPTY_SECTION", message: 'Form section "Nueva sección" has no fields. Add a field or delete the section.' }, definition);
  assert.match(item.text, /La sección .*Nueva sección.* del formulario no tiene campos/);
  assert.match(item.location ?? "", /Visita/);
});

test("describeDiagnostic: layout problems open Formularios and name the section", () => {
  const definition = { entities: [{ key: "visita", label: "Visita", fields: [], layout: { tabs: [{ key: "general", label: "General", sections: [{ key: "a", label: "Datos", fields: ["x"] }, { key: "b", label: "Nueva sección", fields: [] }] }] } }] };
  const item = describeDiagnostic({ path: "entities[0].layout.tabs[0].sections[1].fields", code: "LAYOUT_EMPTY_SECTION", message: 'Form section "Nueva sección" has no fields.' }, definition);
  assert.equal(item.tab, "forms");
  assert.equal(item.location, "Entidad «Visita» › sección «Nueva sección»");
});
