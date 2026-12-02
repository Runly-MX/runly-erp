// Host of composed pages (view kind COMPOSED) inside the ERP shell: gives the shared renderer its
// data transport, the existing declarative entity actions and the standard embedded form.
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { BlueprintRenderer, getBlueprintKind } from "@runly/preview-runtime";
import { extractBlueprintFields } from "@runly/ui/preview";
import { runly } from "../lib/runly";
import { normalizePath } from "../lib/pathUtils";
import { useEntityActions } from "./entity-actions/useEntityActions.jsx";

// Hook factory: stable identity per entity table so the renderer can call it per component.
function entityTable(moduleRows, entity) {
  return moduleRows.find((row) => getBlueprintKind(row) === "TABLE" && row?.schema?.entity === entity) ?? null;
}

export function ComposedPageScreen({ blueprint, params, moduleRows, moduleKey, token, companyId, userProfile, adapters, apiBaseUrl }) {
  const navigate = useNavigate();
  const pagePaths = useMemo(() => new Map(moduleRows.filter((row) => getBlueprintKind(row) === "COMPOSED").map((row) => [row.key, normalizePath(row.schema?.path)])), [moduleRows]);
  const user = useMemo(() => ({ id: userProfile?.id ?? null, name: userProfile?.displayName ?? null, isAdmin: Boolean(userProfile?.isAdmin) }), [userProfile]);

  const runtime = useMemo(() => {
    const labels = new Map();
    const labelOf = (entity, field) => {
      const key = `${entity}.${field}`;
      if (labels.has(key)) return labels.get(key);
      let found;
      const walk = (node) => {
        if (found || !node || typeof node !== "object") return;
        if (!Array.isArray(node) && [node.name, node.key, node.field].includes(field) && typeof node.label === "string") found = node.label;
        for (const value of Object.values(node)) walk(value);
      };
      for (const row of moduleRows) if (row?.schema?.entity === entity) walk(row.schema);
      labels.set(key, found);
      return found;
    };
    // Select values show their option label (en_mantenimiento -> En mantenimiento), from the entity's own blueprints.
    const optionsOf = new Map();
    const valueLabel = (entity, field, value) => {
      const key = `${entity}.${field}`;
      if (!optionsOf.has(key)) {
        let found = null;
        const walk = (node) => {
          if (found || !node || typeof node !== "object") return;
          if (!Array.isArray(node) && [node.field, node.name, node.key].includes(field) && Array.isArray(node.options) && node.options.length) found = new Map(node.options.map((o) => [String(o.value ?? o), o.label ?? String(o.value ?? o).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())]));
          for (const item of Object.values(node)) walk(item);
        };
        for (const row of moduleRows) if (row?.schema?.entity === entity) walk(row.schema);
        optionsOf.set(key, found);
      }
      return optionsOf.get(key)?.get(String(value));
    };
    return {
      navigate,
      fieldLabel: labelOf,
      valueLabel,
      openForm: (entity) => { const table = entityTable(moduleRows, entity); const base = normalizePath(table?.schema?.path ?? ""); if (base) navigate(`${base}/new`); },
      // The renderer calls this like a hook, always in the same order for the same page.
      useEntityActions: (entity, { onChanged } = {}) => {
        const table = entityTable(moduleRows, entity);
        const base = normalizePath(table?.schema?.path ?? "");
        const crudRef = useMemo(() => ({ current: { openCreate: () => navigate(`${base}/new`), openEdit: (id) => navigate(`${base}/${id}/edit`), openDetail: (id) => navigate(`${base}/${id}`), goToList: () => navigate(base) } }), [base]);
        return useEntityActions({ enabled: Boolean(table?.schema?.entityActions), apiBaseUrl, apiPath: table?.schema?.apiPath, token, companyId, user, crudRef, navigate, onChanged });
      },
      renderEntityForm: ({ entity, mode, recordId, onDone }) => {
        const pick = (kind) => moduleRows.find((row) => getBlueprintKind(row) === kind && row?.schema?.entity === entity);
        const tableBlueprint = pick("TABLE"), formBlueprint = pick("FORM"), detailBlueprint = pick("DETAIL");
        return (
          <BlueprintRenderer adapters={adapters} kind="TABLE" tableBlueprint={tableBlueprint} formBlueprint={formBlueprint} detailBlueprint={detailBlueprint}
            fields={extractBlueprintFields(tableBlueprint, formBlueprint, detailBlueprint)} token={token} companyId={companyId} apiBaseUrl={apiBaseUrl} suppressToolbarCreate
            initialMode={mode === "edit" ? "edit" : "create"} recordId={recordId ?? null} onNavigate={() => {}}
            onCreateSuccess={onDone} onEditSuccess={onDone} />
        );
      },
    };
  }, [moduleRows, navigate, token, companyId, user, apiBaseUrl, adapters]);

  return (
    <BlueprintRenderer adapters={adapters} kind="COMPOSED" blueprint={blueprint} moduleKey={moduleKey} companyId={companyId} params={params} pagePaths={pagePaths} runtime={runtime}
      queryPage={async (payload) => { const response = await runly.modules.queryPage(moduleKey, payload, token); return response?.data ?? {}; }} />
  );
}
