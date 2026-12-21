import { companyFetch } from '../../../lib/companyFetch.js'
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider.jsx";
import { getApiUrl } from "../../../lib/runtimeConfig.js";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  EmptyState,
  ChipTabs,
  StatusPill,
  TextField,
  LoadingState,
} from "@runly/ui";
import { CheckCircle2, Eye, FileEdit, Paintbrush, Palette, Save, Type } from "lucide-react";
import { SiteSectionHeader } from "../components/SiteSectionHeader.jsx";
import { PreviewDialog } from "../components/PreviewDialog.jsx";
import { CapabilityButton } from "../components/CapabilityButton.jsx";
import { themeStage, publicationKind } from "../lib/siteModel.js";
import { usePages, useSiteContext, useWebsiteCapabilities } from "../hooks/useWebsite.js";
import { ThemePicker } from "../components/ThemePicker.jsx";
import { ThemePreviewCard } from "../components/ThemePreviewCard.jsx";
import { createWebsiteApi, newIdempotencyKey } from "../lib/websiteApi.js";
import { useScopedSite } from "../hooks/useScopedSite.js";
import { toast } from "sonner";
import { defaultTheme } from "@raulbellosom/atlas-web-builder";
import { usePersistedTab } from "../../../hooks/usePersistedTab.js";
import ThemeColorEditor from "./ThemeColorEditor.jsx";
import ThemeTypographyEditor from "./ThemeTypographyEditor.jsx";

const TABS = ["Colores", "Tipografia"];
const TAB_LABELS = { Colores: "Colores", Tipografia: "Tipografía" };
const TAB_ICONS = { Colores: Palette, Tipografia: Type };

async function apiGet(path, token) {
  const res = await companyFetch(`${getApiUrl()}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// The real preview renders the SAVED draft with the theme CHOSEN for it, on the isolated preview origin (a separate
// tab: it cannot be embedded without weakening isolation). So the edits must be saved and the theme chosen first.
function RealPreviewSteps({ saved, chosen, action }) {
  const rows = [['Guardar los cambios del tema', saved], ['Elegir este tema para el borrador', chosen]]
  return (
    <div className="space-y-2 rounded-lg border border-[hsl(var(--border))] p-3">
      <p className="text-sm font-semibold">Ver el impacto en tus páginas reales</p>
      <ol className="space-y-1 text-xs">
        {rows.map(([label, done], i) => <li key={label} className="flex items-center gap-2"><span className={`grid h-4 w-4 place-items-center rounded-full text-[10px] font-semibold ${done ? 'bg-emerald-700 text-white' : 'bg-[hsl(var(--muted))]'}`}>{done ? '✓' : i + 1}</span><span className={done ? 'text-[hsl(var(--muted-foreground))]' : 'font-medium'}>{label}</span></li>)}
      </ol>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">Se abre privada y de solo lectura en otra pestaña (aislada por seguridad; caduca en 15 minutos).</p>
      {action}
    </div>
  )
}

export default function WebsiteThemeScreen({ siteId: siteIdProp = null }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = usePersistedTab("runly.website.themeTab", TABS, "Colores");
  const [selectedThemeId, setSelectedThemeId] = useState(null);
  const [newThemeOpen, setNewThemeOpen] = useState(false);
  const [newThemeName, setNewThemeName] = useState("");
  const [draft, setDraft] = useState({ tokens: {}, typography: {} });
  const [isDirty, setIsDirty] = useState(false);

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const siteQuery = useScopedSite(siteIdProp);
  const siteId = siteQuery.data?.data?.id ?? null;
  const ctx = useSiteContext(siteIdProp);
  const caps = useWebsiteCapabilities(siteIdProp);
  const pagesQuery = usePages(siteIdProp);
  const [realPreviewOpen, setRealPreviewOpen] = useState(false);
  const site = siteQuery.data?.data ?? null;

  const themesQuery = useQuery({
    queryKey: ["website-themes", siteId, token],
    queryFn: () => apiGet(`/website/themes?siteId=${siteId}`, token),
    enabled: Boolean(token) && Boolean(siteId),
    staleTime: 30_000,
  });
  const themes = themesQuery.data?.data ?? [];

  const activeThemeId = selectedThemeId ?? themes[0]?.id ?? null;

  const themeDetailQuery = useQuery({
    queryKey: ["website-theme", activeThemeId, token],
    queryFn: () => apiGet(`/website/themes/${activeThemeId}`, token),
    enabled: Boolean(token) && Boolean(activeThemeId),
    staleTime: 30_000,
  });
  const themeDetail = themeDetailQuery.data ?? null;

  useEffect(() => {
    if (themeDetail) {
      setDraft({
        tokens: themeDetail.tokens ?? {},
        typography: themeDetail.typography ?? {},
      });
      setIsDirty(false);
    }
  }, [themeDetail?.id]);

  const createThemeMutation = useMutation({
    mutationFn: async (name) => {
      const res = await companyFetch(`${getApiUrl()}/website/themes`, {
        method: "POST",
        headers,
        body: JSON.stringify({ siteId, name, isDefault: themes.length === 0 }),
      });
      if (!res.ok)
        throw new Error(
          (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`,
        );
      return res.json();
    },
    onSuccess: (theme) => {
      toast.success("Tema creado");
      queryClient.invalidateQueries({ queryKey: ["website-themes", siteId] });
      setSelectedThemeId(theme.id);
      setNewThemeOpen(false);
      setNewThemeName("");
    },
    onError: (err) => toast.error(err.message || "Error al crear tema"),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await companyFetch(
        `${getApiUrl()}/website/themes/${activeThemeId}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            tokens: draft.tokens,
            typography: draft.typography,
          }),
        },
      );
      if (!res.ok)
        throw new Error(
          (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`,
        );
      return res.json();
    },
    onSuccess: () => {
      toast.success("Tema guardado");
      setIsDirty(false);
      queryClient.invalidateQueries({
        queryKey: ["website-theme", activeThemeId],
      });
    },
    onError: (err) => toast.error(err.message || "Error al guardar"),
  });

  // Multisite: the chosen theme goes through the revisioned identity draft and
  // reaches the public site on the next publish. The historical route (no siteId)
  // keeps writing the default site directly.
  const appliedThemeId = siteIdProp ? (site?.draftIdentity?.themeId ?? site?.themeId ?? null) : (site?.themeId ?? null);
  const useSiteThemeMutation = useMutation({
    mutationFn: async () => {
      if (siteIdProp) {
        // Page saves bump the site revision, so the cached site here is usually stale.
        const api = createWebsiteApi(token);
        const fresh = (await api.getSite(siteIdProp)).data;
        return api.saveIdentity(siteIdProp, { themeId: activeThemeId }, fresh.draftRevision, newIdempotencyKey());
      }
      const res = await companyFetch(`${getApiUrl()}/website/site/${site.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ themeId: activeThemeId }),
      });
      if (!res.ok) throw new Error("Error al aplicar tema");
      return res.json();
    },
    onSuccess: () => {
      toast.success(siteIdProp ? "Tema elegido en el borrador. Se aplica al publicar." : "Tema aplicado al sitio");
      queryClient.invalidateQueries({ queryKey: ["website-site"] });
      queryClient.invalidateQueries({ queryKey: ["website"] });
    },
    onError: (err) => toast.error(err?.code === "revision_conflict" ? "El sitio cambió. Recarga e inténtalo de nuevo." : "Error al aplicar el tema"),
  });

  // saved (library) -> chosen in the draft -> published. Never "En uso" for something visitors do not see.
  const stage = themeStage({ themeId: activeThemeId, draftThemeId: appliedThemeId, hasRelease: Boolean(site?.activeReleaseId), themePending: (ctx.state?.hasPending === true) && (ctx.site.data?.changes ?? []).some((change) => change.kind === "theme") });
  const appliedStage = themeStage({ themeId: appliedThemeId, draftThemeId: appliedThemeId, hasRelease: Boolean(site?.activeReleaseId), themePending: (ctx.site.data?.changes ?? []).some((change) => change.kind === "theme") });
  const zipLive = publicationKind(ctx.site.data, ctx.release.data) === "dist";

  function updateDraft(key, value) {
    setDraft((d) => ({ ...d, [key]: value }));
    setIsDirty(true);
  }

  // Back to Atlas' base palette and fonts (builder themes) or empty typography (older themes); saved only on Guardar.
  function resetStyles() {
    const builder = draft.tokens?.color && typeof draft.tokens.color === "object";
    setDraft({ tokens: builder ? { ...draft.tokens, color: { ...defaultTheme.tokens.color }, font: { ...defaultTheme.tokens.font } } : {}, typography: {} });
    setIsDirty(true);
  }

  if (siteQuery.isPending) return <LoadingState variant="page" />;

  if (!siteId) {
    return (
      <div className="p-4 md:p-6 space-y-5">
        <SiteSectionHeader icon={Palette} tone="violet" title="Tema" description="Personaliza los colores y la tipografía del sitio público." />
        <EmptyState
          icon={Palette}
          title="Sitio web no configurado"
          description='Configura tu sitio web primero desde la sección "Sitio web".'
        />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-5 h-full">
      <SiteSectionHeader
        icon={Palette}
        tone="violet"
        title="Tema"
        description="Personaliza los colores y la tipografía del sitio público."
        meta={zipLive ? <StatusPill tone="neutral">El sitio publicado es un ZIP: el tema no se aplica hasta publicar desde Atlas</StatusPill> : undefined}
      />

      {themesQuery.isPending ? (
        <LoadingState message="Cargando temas..." />
      ) : themes.length === 0 ? (
        <EmptyState
          icon={Paintbrush}
          title="Todavía no hay temas"
          description="Crea un tema para definir los colores y las fuentes de tu sitio."
          action={{ label: "Crear primer tema", onClick: () => setNewThemeOpen(true) }}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="min-w-0 space-y-4">
            {themes.length > 0 && (
              <ThemePicker
                onCreate={() => setNewThemeOpen(true)}
                themes={themes}
                activeThemeId={activeThemeId}
                appliedThemeId={appliedThemeId}
                appliedStage={appliedStage}
                onSelect={(id) => { setSelectedThemeId(id); setIsDirty(false); }}
              />
            )}

            {themeDetailQuery.isPending ? (
              <LoadingState message="Cargando tema..." />
            ) : themeDetail ? (
              <div className="space-y-4 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
                <div className="space-y-3">
                  <ChipTabs
                    ariaLabel="Secciones del tema"
                    showDescription={false}
                    tabs={TABS.map((tab) => ({ value: tab, label: TAB_LABELS[tab], icon: TAB_ICONS[tab], badge: isDirty ? "*" : undefined }))}
                    value={activeTab}
                    onChange={setActiveTab}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {appliedThemeId !== activeThemeId ? (
                      <Button variant="outline" size="sm" onClick={() => useSiteThemeMutation.mutate()} disabled={useSiteThemeMutation.isPending}>
                        <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden />
                        Elegir para el borrador
                      </Button>
                    ) : (
                      stage === "published"
                        ? <StatusPill tone="success" icon={CheckCircle2}>Publicado</StatusPill>
                        : <StatusPill tone="warning" icon={FileEdit}>En el borrador · se publica al publicar</StatusPill>
                    )}
                    <Button size="sm" variant="ghost" onClick={resetStyles} title="Vuelve a los colores y fuentes base de Atlas; no se guarda hasta que pulses Guardar tema">Restablecer</Button>
                    <Button size="sm" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !isDirty}>
                      <Save className="mr-1.5 h-4 w-4" aria-hidden />
                      {saveMutation.isPending ? "Guardando..." : "Guardar tema"}
                    </Button>
                  </div>
                </div>

                {activeTab === "Colores" ? (
                  <ThemeColorEditor tokens={draft.tokens} onChange={(tokens) => updateDraft("tokens", tokens)} />
                ) : (
                  <ThemeTypographyEditor typography={draft.typography} onChange={(typography) => updateDraft("typography", typography)} tokens={draft.tokens} onTokensChange={(tokens) => updateDraft("tokens", tokens)} />
                )}
              </div>
            ) : null}
          </div>

          <ThemePreviewCard tokens={draft.tokens} typography={draft.typography} isDirty={isDirty} realPreview={<RealPreviewSteps saved={!isDirty} chosen={appliedThemeId === activeThemeId} action={<CapabilityButton capability={caps.previewSite} variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal text-left" disabled={isDirty || appliedThemeId !== activeThemeId} onClick={() => setRealPreviewOpen(true)}><Eye className="mr-1.5 h-4 w-4" aria-hidden />Abrir el borrador en una pestaña segura</CapabilityButton>} />} />
        </div>
      )}

      <PreviewDialog open={realPreviewOpen} onOpenChange={setRealPreviewOpen} siteId={siteIdProp} draftPageIds={(pagesQuery.data ?? []).filter((page) => page.visibility === "public").map((page) => page.id)} title="Vista previa del borrador guardado" />

      <Dialog open={newThemeOpen} onOpenChange={setNewThemeOpen}>
        <DialogContent size="md">
          <DialogHeader icon={Paintbrush}>
            <DialogTitle>Nuevo tema</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createThemeMutation.mutate(newThemeName);
            }}
            className="space-y-4 py-2"
          >
            <TextField
              label="Nombre del tema"
              value={newThemeName}
              onChange={(e) => setNewThemeName(e.target.value)}
              placeholder="Predeterminado"
              required
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewThemeOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={createThemeMutation.isPending || !newThemeName.trim()}>
                {createThemeMutation.isPending ? "Creando..." : "Crear"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
