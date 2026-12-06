// Home entry: Home 2.0 by default, the classic Home while a person keeps it
// ("app.view" homeLayout, reversible from both screens). The preference is the one
// the shell already loads at start, so this adds no request.
import { lazy, Suspense, useEffect } from "react";
import { bootMark } from "../lib/bootTrace";
import { useAppViewPrefs } from "../hooks/useAppViewPrefs";
import { WorkspaceHome } from "./home/WorkspaceHome";

const ClassicHome = lazy(() => import("./home/ClassicHome").then((m) => ({ default: m.ClassicHome })));

export function HomeScreen() {
  const { homeLayout, isLoading } = useAppViewPrefs();
  useEffect(() => { if (!isLoading) bootMark("home-mounted"); }, [isLoading]);
  // Wait for the preference so a person on the classic Home never sees the other one flash.
  if (isLoading) return null;
  if (homeLayout === "classic") {
    return (
      <Suspense fallback={null}>
        <ClassicHome />
      </Suspense>
    );
  }
  return <WorkspaceHome />;
}
