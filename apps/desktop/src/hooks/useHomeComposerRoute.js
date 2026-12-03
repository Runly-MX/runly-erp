import { useLocation } from "react-router-dom";
import { useAppViewPrefs } from "./useAppViewPrefs";
import { isHomeComposerRoute } from "../lib/homeViews";

// Shared answer to "is the Home composer this screen's search?" for the top bar
// and anything else that must step aside. Reads the already-loaded "app.view".
export function useHomeComposerRoute() {
  const { pathname, search } = useLocation();
  const { homeLayout, homeView, isLoading } = useAppViewPrefs();
  return isHomeComposerRoute({ pathname, search, homeLayout, homeView, prefsLoading: isLoading });
}
