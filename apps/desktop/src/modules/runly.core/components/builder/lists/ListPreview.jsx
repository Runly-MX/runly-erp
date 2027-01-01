// The production RunlyTable fed the schema the compiler will emit, over sample rows.
// Its transport answers locally, so nothing reaches the network or saved preferences.
import { useMemo } from "react";
import { RunlyTable, RuntimeAdaptersProvider } from "@runly/ui";
import { Eye } from "lucide-react";
import { buildListSchema } from "@runly/module-compiler/list-view";
import { toLayoutTemplateEntity } from "@runly/module-compiler/layout-views";
import { sampleResponse, sampleRows } from "../../../lib/listHelpers";

export function ListPreview({ definition, entity, list }) {
  const entities = definition.entities ?? [];
  const draft = { ...entity, list };
  const templateEntity = toLayoutTemplateEntity(definition.key, draft);
  const schema = buildListSchema({
    key: definition.key,
    icon: definition.icon,
    entities: entities.map((item) => (item.key === entity.key ? templateEntity : toLayoutTemplateEntity(definition.key, item))),
  }, templateEntity);
  // The table keeps view mode and columns from its first render: remount when the design changes.
  const signature = JSON.stringify(schema);
  const adapters = useMemo(() => {
    const rows = sampleRows(draft, entities);
    return {
      // A session id keeps the renderer from storing view mode, filters or URL state.
      sessionId: "builder-list-preview",
      transport: {
        fetch: async (url) => (String(url).includes("/profile/")
          ? new Response(null, { status: 404 })
          : new Response(JSON.stringify(sampleResponse(String(url), draft, entities, rows)), { headers: { "Content-Type": "application/json" } })),
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, definition.entities, entity.key]);

  return (
    <div className="space-y-3" data-testid="list-preview">
      <p className="flex items-center gap-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))]"><Eye className="h-3.5 w-3.5" aria-hidden="true" />Vista previa con datos de ejemplo</p>
      <RuntimeAdaptersProvider value={adapters}>
        <RunlyTable key={signature} blueprint={{ key: `preview.${entity.key}.list`, kind: "TABLE", schema }} apiBaseUrl="" />
      </RuntimeAdaptersProvider>
    </div>
  );
}
