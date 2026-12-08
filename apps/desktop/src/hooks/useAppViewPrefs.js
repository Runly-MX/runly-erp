import { useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../auth/AuthProvider";
import { runly } from "../lib/runly";
import { DEFAULTS, normalizeAppViewPrefs } from "./appViewPrefsDefaults";

export { DEFAULTS };

const PREF_KEY = "app.view";

export function useAppViewPrefs() {
  const { session } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();
  const debounceRef = useRef(null);

  // Keyed by user (not token): a token refresh must not drop the cached favorites for a moment. Still per user.
  const queryKey = ["user-preferences", PREF_KEY, session?.user?.id ?? "anonymous"];

  const { data, isLoading } = useQuery({
    queryKey,
    queryFn: () => runly.profile.getPreference(PREF_KEY, token),
    enabled: Boolean(token),
    staleTime: 300_000,
    // The preference is cosmetic: one quick retry, then the Home opens with the last good value or the defaults.
    retry: 1,
    retryDelay: 800,
    // A failed read is not re-fired by every component that mounts (Home blanks while it loads, so that looped); focus/reconnect still recover it.
    retryOnMount: false,
  });

  const mutation = useMutation({
    mutationFn: (value) => runly.profile.setPreference(PREF_KEY, value, token),
  });

  const prefs = normalizeAppViewPrefs(data?.value);

  function saveDebounced(next) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      mutation.mutate(next);
    }, 500);
  }

  function update(changes) {
    const next = { ...prefs, ...changes };
    queryClient.setQueryData(queryKey, { value: next });
    saveDebounced(next);
  }

  return {
    sortMode: prefs.sortMode,
    viewMode: prefs.viewMode,
    favoritesFirst: prefs.favoritesFirst,
    favorites: prefs.favorites,
    homeLayout: prefs.homeLayout,
    homeView: prefs.homeView,
    isLoading,
    setHomeLayout: (layout) => update({ homeLayout: layout }),
    setHomeView: (view) => update({ homeView: view }),
    setSortMode: (mode) => update({ sortMode: mode }),
    setViewMode: (mode) => update({ viewMode: mode }),
    toggleFavoritesFirst: () =>
      update({ favoritesFirst: !prefs.favoritesFirst }),
    toggleFavorite: (key) =>
      update({
        favorites: prefs.favorites.includes(key)
          ? prefs.favorites.filter((k) => k !== key)
          : [...prefs.favorites, key],
      }),
    isFavorite: (key) => prefs.favorites.includes(key),
  };
}
