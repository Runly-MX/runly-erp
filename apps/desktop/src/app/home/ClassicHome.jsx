// The previous Home, kept behind the "app.view" homeLayout preference while Home 2.0 is validated.
import { useEffect, useMemo, useRef, useState } from "react";
import { Briefcase, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useRuntimeModules } from "../useRuntimeModules";
import { useModuleLauncher } from "../../hooks/useModuleLauncher";
import { useAppViewPrefs } from "../../hooks/useAppViewPrefs";
import { filterModulesByQuery, readRecentModuleKeys, removeRecentModule } from "../../lib/recentModules";
import { isTypingTarget } from "../../lib/homeViews";
import { HomeHeader } from "./HomeHeader";
import { HomeWidgetsSection } from "./HomeWidgetsSection";
import { HomeAppCatalog } from "./HomeAppCatalog";

const RECENT_LIMIT = 6;

export function ClassicHome() {
  const { userProfile } = useAuth();
  const { availableModules, isLoading: modulesLoading, isError: modulesFailed, error: modulesErrorDetail } = useRuntimeModules();
  // Only a request that never reached the API (no HTTP status) means "offline";
  // 401/409/5xx answers come from a server that is up.
  const modulesError = modulesFailed && !modulesErrorDetail?.status;
  const launcher = useModuleLauncher(availableModules);
  const { setHomeLayout } = useAppViewPrefs();

  const [query, setQuery] = useState("");
  const [recentKeys, setRecentKeys] = useState(readRecentModuleKeys);
  const searchRef = useRef(null);
  const firstName = userProfile?.firstName ?? userProfile?.displayName ?? "tú";

  const results = useMemo(() => (query.trim() ? filterModulesByQuery(availableModules, query) : null), [availableModules, query]);
  const modulesByKey = useMemo(() => new Map(availableModules.map((m) => [m.key, m])), [availableModules]);
  const recentModules = useMemo(
    () => recentKeys.map((k) => modulesByKey.get(k)).filter(Boolean).slice(0, RECENT_LIMIT),
    [modulesByKey, recentKeys],
  );

  // "/" focuses the app search from anywhere on Home (unless already typing).
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(document.activeElement)) return;
      e.preventDefault();
      searchRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function handleQueryKeyDown(e) {
    if (e.key === "Escape") setQuery("");
    else if (e.key === "Enter" && results?.length) {
      e.preventDefault();
      launcher.launch(results[0]);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-6 md:px-8 md:py-8">
      <HomeHeader
        ref={searchRef}
        firstName={firstName}
        isOffline={modulesError}
        query={query}
        onQueryChange={setQuery}
        onQueryKeyDown={handleQueryKeyDown}
        recentModules={recentModules}
        onLaunch={launcher.launch}
        onRemoveRecent={(key) => {
          removeRecentModule(key);
          setRecentKeys((keys) => keys.filter((k) => k !== key));
        }}
        isOfflineBlocked={launcher.isOfflineBlocked}
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link to="/app/work"><Briefcase size={14} aria-hidden /> Mi trabajo</Link>
            </Button>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setHomeLayout("workspace")}>
              <Sparkles size={14} aria-hidden /> Nuevo Inicio
            </Button>
          </>
        }
      />

      {!query && !modulesLoading && <HomeWidgetsSection modulesByKey={modulesByKey} />}

      <HomeAppCatalog
        modules={availableModules}
        loading={modulesLoading}
        results={results}
        query={query}
        onClearQuery={() => setQuery("")}
        launcher={launcher}
      />
    </div>
  );
}
