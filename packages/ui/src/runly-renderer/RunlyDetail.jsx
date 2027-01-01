import { useMemo, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../components/Alert.jsx";
import { Button } from "../components/Button.jsx";
import { AttachmentsPanel } from "../components/AttachmentsPanel.jsx";
import { AuditTrail } from "../components/AuditTrail.jsx";
import { DetailSectionShell } from "./detail-section-shell.jsx";
import { RelationCardSection, RelationListSection } from "./detail-relation-sections.jsx";
import {
  buildKeyFacts,
  resolveHeroModel,
  resolveKpis,
  splitBlankFields,
  splitSectionsByColumn,
} from "./detail-presentation.js";
import { HeroContainer } from "./runly-detail-hero.jsx";
import { resolveRecordTabs } from "./schema-tabs.js";
import { isElementVisible } from "./visibility-rules.js";
import { SchemaTabBar } from "./SchemaTabBar.jsx";
import { resolveAlerts } from "./record-summary.js";
import { normalizeFieldMap, normalizeSections } from "./detail-sections.js";
import { plainValue, renderValue, sectionCopyText, shownFields } from "./detail-values.jsx";
import { DetailFieldsSection } from "./detail-fields-section.jsx";
import { DetailSelectionBar } from "./DetailSelectionBar.jsx";
import { cn } from "../lib/utils.js";

const MOBILE_ORDER = "min-w-0 order-(--mobile-order) lg:order-none";
// Screen-owned extras (mainExtra / asideExtra / extras): stack their cards with
// the same gap-6 the section columns use, and collapse when nothing renders inside.
const EXTRA_STACK = "flex min-w-0 flex-col gap-6 empty:hidden";
const TWO_COLUMNS = "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]";
const EMPTY_TAB_TEXT = { related: "Nada relacionado todavía.", activity: "Sin actividad todavía." };
const MAX_UNFILLED = 8;

export function RunlyDetail({
  blueprint,
  fields,
  data: dataProp,
  loading = false,
  onEdit,
  onBack,
  heroActions,
  token,
  apiBaseUrl,
  companyId = null,
  componentRegistry = null,
  onAttachmentsChange,
  // Screen-owned content (connection sections, canvas references, ...)
  // appended inside the main / aside column instead of a full-width row
  // under the whole detail. With record tabs it lives under "Relacionados".
  mainExtra = null,
  asideExtra = null,
  // ({ param, value, label, displayValue, field }) => void. Fields declaring
  // `filterBy: { param, valueField? }` get a magnifier that calls it so the
  // host can open its list filtered by that exact value.
  onFilterByValue = null,
  // { [fieldName]: ReactNode | (data) => ReactNode } extra controls (icon buttons)
  // rendered right after a field value in "fields" sections, next to the
  // optional filterBy magnifier. The host owns state/dialogs.
  fieldActions = null,
  // Opens the host's edit form; enables "Sin llenar" chips and file uploads.
  onFill = null,
  // { summary, activity, related }: nodes placed in the matching record tab.
  extras = null,
}) {
  const schema = blueprint?.schema ?? {};
  const fieldMap = useMemo(() => normalizeFieldMap(fields), [fields]);
  const sections = useMemo(
    () => normalizeSections(schema, fieldMap),
    [schema, fieldMap],
  );
  // loading=true + no data yet: fall back to {} so the section/hero shell
  // renders immediately with blank ("—") field values, instead of this whole
  // tree being swapped in for the first time only once real data arrives (that
  // swap caused a "first paint" flash). Callers that never pass `loading` get
  // the "Sin información" alert when there is no data.
  const data =
    loading && (!dataProp || typeof dataProp !== "object") ? {} : dataProp;
  const heroModel = useMemo(
    () =>
      data && typeof data === "object"
        ? resolveHeroModel(schema, data, fieldMap)
        : null,
    [schema, data, fieldMap],
  );
  const kpiItems = useMemo(
    () => (data && typeof data === "object" ? resolveKpis(schema, data) : []),
    [schema, data],
  );
  const shown = useMemo(
    () => sections.filter((section) => isElementVisible(section, data ?? {})),
    [sections, data],
  );
  const recordTabs = useMemo(
    () =>
      resolveRecordTabs(schema, shown, {
        hasRelatedExtra: Boolean(mainExtra || asideExtra || extras?.related),
        hasActivityExtra: Boolean(extras?.activity),
      }),
    [schema, shown, mainExtra, asideExtra, extras],
  );
  const tabs = useMemo(
    () => recordTabs.tabs.filter((tab) => isElementVisible(tab, data ?? {})),
    [recordTabs, data],
  );
  const { derived, tabOf } = recordTabs;
  const [activeTab, setActiveTab] = useState(null);
  const [visited, setVisited] = useState(() => new Set());
  // Field selection mode: checkboxes next to each field + floating action bar.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedFields, setSelectedFields] = useState(() => new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const [galleryCount, setGalleryCount] = useState(null);
  const [panelCounts, setPanelCounts] = useState({});
  const fileSignatures = useRef(new Map());
  const filesRef = useRef(null);
  const currentTab = tabs.some((tab) => tab.key === activeTab) ? activeTab : (tabs[0]?.key ?? null);

  if (!loading && (!data || typeof data !== "object")) {
    return (
      <Alert variant="warning">
        <AlertTitle>Sin información</AlertTitle>
        <AlertDescription>
          No hay datos para mostrar en el detalle.
        </AlertDescription>
      </Alert>
    );
  }

  const openTab = (key) => {
    setVisited((prev) => new Set([...prev, currentTab, key]));
    setActiveTab(key);
  };
  const inTab = (key) => (tabs.length ? shown.filter((section) => tabOf(section) === key) : shown);

  const record = data ?? {};
  // The summary does not repeat what the hero already says, unless the field
  // has its own action; its filter button moves to the hero with it.
  const inHero = new Set(
    heroModel
      ? [
          heroModel.titleField,
          heroModel.statusField,
          ...heroModel.subtitleFields,
          ...buildKeyFacts(heroModel, kpiItems, record).map((fact) => fact.key),
        ]
      : [],
  );
  const heroFilters = {};
  const fieldLayout = new Map();
  const unfilled = [];
  for (const section of shown) {
    if (section.type !== "fields") continue;
    const all = shownFields(section, fieldMap, record);
    for (const field of all) if (field.filterBy) heroFilters[field.name] = field.filterBy;
    const own = all.filter(
      (field) => !inHero.has(field.name) || fieldActions?.[field.name],
    );
    const { visible, blank } = loading ? { visible: own, blank: [] } : splitBlankFields(own, record, fieldActions);
    fieldLayout.set(section.id, visible);
    if (!blank.length) continue;
    const wholeSection = own.length === all.length && !visible.length;
    unfilled.push(...(wholeSection && section.title ? [section.title] : blank.map((field) => field.label)));
  }
  const isDrawn = (section) => section.type !== "fields" || fieldLayout.get(section.id).length > 0;

  // Selectable fields in display order (drawn "fields" sections of this tab).
  const onSummary = !derived || currentTab === "summary";
  const selectable = [];
  for (const section of onSummary ? inTab(currentTab) : []) {
    for (const field of fieldLayout.get(section.id) ?? []) {
      if (!selectable.some((f) => f.name === field.name)) selectable.push(field);
    }
  }
  const selectedEntries = selectable
    .filter((field) => selectedFields.has(field.name))
    .map((field) => ({ label: field.label, text: plainValue(field, data[field.name], data).trim() }))
    .filter((entry) => entry.text);
  const toggleField = (name) =>
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedFields(new Set());
  };

  const fallbackActions =
    onBack || onEdit ? (
      <>
        {onBack && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onBack?.()}
          >
            Volver
          </Button>
        )}
        {onEdit && (
          <Button type="button" size="sm" onClick={() => onEdit?.(data)}>
            Editar
          </Button>
        )}
      </>
    ) : null;

  // Diff labels for the audit section come from the blueprint's own fields.
  const auditLabels = Object.fromEntries(
    [...fieldMap.entries()].map(([name, field]) => [name, { label: field?.label ?? name, type: field?.type ?? null, options: field?.options ?? null }]),
  );

  const fileSections = shown.filter((section) => section.type === "attachments");
  // The gallery's list is the record's file count only when it is the one files section.
  const galleryIsAllFiles =
    fileSections.length === 1 && fileSections[0].attachments?.listPath === heroModel?.imageDocsPath;
  const fileCount = fileSections.every((section) => panelCounts[section.id]?.recordId === data?.id)
    ? fileSections.reduce((total, section) => total + panelCounts[section.id].count, 0)
    : galleryIsAllFiles && galleryCount?.recordId === data?.id
      ? galleryCount.count
      : null;
  const filesChanged = (section, change) => {
    const items = change?.associated ?? [];
    const key = `${data?.id}:${section.id}`;
    const signature = items.map((item) => `${item.id}:${item.isCover}:${item.sortOrder}`).join();
    const previous = fileSignatures.current.get(key);
    fileSignatures.current.set(key, signature);
    if (previous !== undefined && previous !== signature) setReloadKey((value) => value + 1);
    setPanelCounts((prev) => ({ ...prev, [section.id]: { recordId: data?.id, count: items.length } }));
    onAttachmentsChange?.(change);
  };
  const addPhotos =
    onFill && fileSections.length
      ? () => {
          if (tabs.length) openTab(tabOf(fileSections[0]));
          requestAnimationFrame(() => {
            filesRef.current?.focus({ preventScroll: true });
            filesRef.current?.scrollIntoView({ block: "nearest" });
          });
        }
      : null;

  const renderSection = (section) => (
    <DetailSectionShell
      key={section.id}
      section={section}
      copyText={sectionCopyText(section, fieldMap, record)}
    >
      {section.type === "attachments" ? (
        <div ref={section.id === fileSections[0]?.id ? filesRef : undefined} tabIndex={-1} className="focus:outline-none">
          {/* Two panels listening to the window would both take one drop. */}
          <AttachmentsPanel
            apiBaseUrl={apiBaseUrl}
            token={token}
            companyId={companyId}
            recordId={data?.id ?? null}
            config={section.attachments ?? {}}
            context="detail"
            readOnly={!onFill}
            allowRemove={false}
            windowDrop={fileSections.length === 1}
            showHeading={false}
            onChange={(change) => filesChanged(section, change)}
          />
        </div>
      ) : null}

      {section.type === "relation-card" ? (
        <RelationCardSection
          section={section}
          data={data}
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
        />
      ) : null}

      {section.type === "relation-list" ? (
        <RelationListSection
          section={section}
          data={data}
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
        />
      ) : null}

      {section.type === "audit" ? (
        <AuditTrail
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
          entityType={section.audit?.entityType ?? schema?.entity}
          entityId={data?.id ?? null}
          changeLabels={auditLabels}
        />
      ) : null}

      {section.type === "component" ? (() => {
        const Comp = componentRegistry?.resolve?.(section.component) ?? null;
        if (!Comp) {
          return (
            <div className="rounded-md border border-dashed border-[hsl(var(--border))] px-4 py-3 text-sm text-[hsl(var(--muted-foreground))]">
              Componente "{section.component}" no está registrado.
            </div>
          );
        }
        return (
          <Comp data={data} apiBaseUrl={apiBaseUrl} token={token} companyId={companyId} />
        );
      })() : null}

      {section.type === "fields" ? (
        <DetailFieldsSection
          section={section}
          fields={fieldLayout.get(section.id)}
          data={data}
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
          copyOnDoubleClick={schema.copyOnDoubleClick === true}
          selectMode={selectMode}
          selectedFields={selectedFields}
          onToggleField={toggleField}
          onFilterByValue={onFilterByValue}
          fieldActions={fieldActions}
        />
      ) : null}
    </DetailSectionShell>
  );

  const unfilledChip = "rounded-sm bg-[hsl(var(--muted))] px-2 py-1";
  const unfilledRow =
    unfilled.length && !loading && !selectMode ? (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-[hsl(var(--border))] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
        <span>Sin llenar:</span>
        {unfilled.slice(0, MAX_UNFILLED).map((label, index) =>
          onFill ? (
            <button
              key={`${label}-${index}`}
              type="button"
              onClick={() => onFill()}
              className={cn(unfilledChip, "font-medium transition-colors duration-150 hover:text-[hsl(var(--foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] motion-reduce:transition-none")}
            >
              + {label}
            </button>
          ) : (
            <span key={`${label}-${index}`} className={unfilledChip}>{label}</span>
          ),
        )}
        {unfilled.length > MAX_UNFILLED ? <span>+{unfilled.length - MAX_UNFILLED}</span> : null}
      </div>
    ) : null;

  const renderPanel = (key) => {
    const panelSections = inTab(key).filter(isDrawn);
    const isSummary = !tabs.length || key === (derived ? "summary" : tabs[0].key);
    const takesExtras = !tabs.length || key === (derived ? "related" : currentTab);
    const mainNode = takesExtras ? mainExtra : null;
    const asideNode = takesExtras ? asideExtra : null;
    const allExtras = [extras?.summary, extras?.activity, extras?.related];
    const ownExtras = derived ? [extras?.[key]] : !tabs.length || isSummary ? allExtras : [];
    const extraNode = ownExtras.some(Boolean) ? (
      <div className={EXTRA_STACK}>
        {ownExtras.map((node, index) => <div key={index} className="contents">{node}</div>)}
      </div>
    ) : null;
    const unfilledNode = isSummary ? unfilledRow : null;
    const secondary = derived && (key === "activity" || key === "related");

    // A tab holding only screen-owned nodes: they may all render nothing, and
    // only CSS :empty can tell.
    if (secondary && !panelSections.length) {
      const columns = mainNode && asideNode;
      return (
        <div className={columns ? undefined : "max-w-4xl"}>
          <div className={cn("peer empty:hidden", columns ? TWO_COLUMNS : "flex flex-col gap-6")}>
            {mainNode || ownExtras[0] ? <div className={EXTRA_STACK}>{mainNode}{ownExtras[0]}</div> : null}
            {asideNode ? <div className={EXTRA_STACK}>{asideNode}</div> : null}
          </div>
          <p className="hidden rounded-md border border-dashed border-[hsl(var(--border))] px-4 py-6 text-center text-sm text-[hsl(var(--muted-foreground))] peer-empty:block">
            {EMPTY_TAB_TEXT[key]}
          </p>
        </div>
      );
    }

    const split = splitSectionsByColumn(panelSections, derived && key === "files" ? null : schema?.layout);
    const hasAside = split.aside.length > 0 || Boolean(asideNode);
    const hasMain = split.main.length > 0 || Boolean(mainNode) || Boolean(unfilledNode);
    const twoColumn = split.twoColumn && (!derived || (hasAside && hasMain));

    if (!twoColumn) {
      return (
        <div className={cn("space-y-6", secondary && "max-w-4xl")}>
          {panelSections.map(renderSection)}
          {mainNode ? <div className={EXTRA_STACK}>{mainNode}</div> : null}
          {asideNode ? <div className={EXTRA_STACK}>{asideNode}</div> : null}
          {extraNode}
          {unfilledNode}
        </div>
      );
    }

    // Mobile order of main sections, and of aside ones that ask to follow one.
    const mobileOrder = new Map(split.main.map((section, index) => [section.id, (index + 1) * 10]));
    const asideMobileOrder = (section) =>
      section.mobileAfter && mobileOrder.has(section.mobileAfter) ? mobileOrder.get(section.mobileAfter) + 5 : 10000;
    const ordered = (order, node, className) =>
      node ? (
        <div className={cn(MOBILE_ORDER, className)} style={{ "--mobile-order": order }}>{node}</div>
      ) : null;

    // The aside column keeps a 300px floor so file lists, thumbnails and
    // activity feeds never collapse to an unreadable width on narrow lg
    // viewports. Below lg the columns are flattened (display: contents) so an
    // aside section with `mobileAfter` can sit right after that main section.
    return (
      <div className={TWO_COLUMNS}>
        <div className="contents lg:block lg:min-w-0 lg:space-y-6">
          {split.main.map((section) => (
            <div key={section.id} className={MOBILE_ORDER} style={{ "--mobile-order": mobileOrder.get(section.id) }}>{renderSection(section)}</div>
          ))}
          {ordered(5000, mainNode, EXTRA_STACK)}
          {ordered(6000, extraNode)}
          {ordered(7000, unfilledNode)}
        </div>
        <div className="contents lg:block lg:min-w-0 lg:space-y-6">
          {split.aside.map((section) => (
            <div key={section.id} className={MOBILE_ORDER} style={{ "--mobile-order": asideMobileOrder(section) }}>{renderSection(section)}</div>
          ))}
          {ordered(20000, asideNode, EXTRA_STACK)}
        </div>
        {split.full.length > 0 && (
          <div className="order-last min-w-0 space-y-6 lg:col-span-2">{split.full.map(renderSection)}</div>
        )}
      </div>
    );
  };

  const selectControls = selectable.length > 0 ? (
    <div className="flex shrink-0 items-center gap-2">
      {selectMode ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              setSelectedFields(
                selectedFields.size === selectable.length ? new Set() : new Set(selectable.map((f) => f.name)),
              )
            }
          >
            {selectedFields.size === selectable.length ? "Quitar selección" : "Seleccionar todos"}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={exitSelectMode}>
            Listo
          </Button>
        </>
      ) : (
        <Button type="button" variant="ghost" size="sm" onClick={() => setSelectMode(true)} aria-label="Seleccionar campos" title="Seleccionar campos">
          <ListChecks className="h-4 w-4 sm:hidden" aria-hidden="true" />
          <span className="hidden sm:inline">Seleccionar campos</span>
        </Button>
      )}
    </div>
  ) : null;
  const barTabs = tabs.map((tab) => (derived && tab.key === "files" ? { ...tab, count: fileCount } : tab));
  // Visited tabs stay mounted (hidden) so half-written input survives.
  const panelKeys = tabs.length
    ? tabs.map((tab) => tab.key).filter((key) => key === currentTab || visited.has(key))
    : [null];

  return (
    <div className="min-w-0 space-y-6">
      {heroModel ? (
        <HeroContainer
          heroModel={heroModel}
          kpiItems={kpiItems}
          data={data}
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
          actions={heroActions ?? fallbackActions}
          renderValue={renderValue}
          copyOnDoubleClick={schema.copyOnDoubleClick === true}
          alerts={loading ? [] : resolveAlerts(schema.alerts, record)}
          filters={heroFilters}
          onFilterByValue={onFilterByValue}
          onFill={onFill}
          onAddPhotos={addPhotos}
          reloadKey={reloadKey}
          coverConfig={onFill ? (fileSections.find((section) => section.attachments?.listPath === heroModel.imageDocsPath)?.attachments ?? null) : null}
          onFileCount={(count) => setGalleryCount({ recordId: data?.id, count })}
        />
      ) : (
        (onBack || onEdit) && (
          <div className="flex items-center justify-end gap-2">
            {onBack && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onBack?.()}
              >
                Volver
              </Button>
            )}
            {onEdit && (
              <Button type="button" onClick={() => onEdit?.(data)}>
                Editar
              </Button>
            )}
          </div>
        )
      )}

      {tabs.length ? (
        <div className="flex items-end gap-3 border-b border-[hsl(var(--border))]">
          <SchemaTabBar variant="line" tabs={barTabs} activeKey={currentTab} onChange={openTab} />
          {selectControls ? <div className="ml-auto pb-1">{selectControls}</div> : null}
        </div>
      ) : selectControls ? (
        <div className="flex justify-end">{selectControls}</div>
      ) : null}

      {sections.length === 0 && (
        <Alert variant="warning">
          <AlertTitle>Detalle sin secciones</AlertTitle>
          <AlertDescription>
            Esta vista no tiene <code>schema.sections</code> configurado.
          </AlertDescription>
        </Alert>
      )}

      {panelKeys.map((key) => (
        <div key={key ?? "all"} hidden={key !== null && key !== currentTab}>
          {renderPanel(key)}
        </div>
      ))}

      {selectMode && selectable.length ? (
        <DetailSelectionBar
          entries={selectedEntries}
          exportName={schema.entity}
          onClear={() => setSelectedFields(new Set())}
        />
      ) : null}
    </div>
  );
}
