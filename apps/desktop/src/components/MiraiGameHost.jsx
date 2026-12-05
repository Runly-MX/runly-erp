// Mounted once in the app shell: the game opens from any screen (the /jugar command, five taps on MirAI)
// and its code loads only then.
import { Suspense, lazy } from "react";
import { useColoring, usePlaying } from "../lib/miraiCostume";

const MiraiColorDialog = lazy(() => import("../app/home/MiraiColorDialog"));
const MiraiGame = lazy(() => import("../app/home/MiraiGame"));

export function MiraiGameHost() {
  const playing = usePlaying();
  const coloring = useColoring();
  if (!playing && !coloring) return null;
  return <Suspense fallback={null}>{playing ? <MiraiGame open /> : <MiraiColorDialog />}</Suspense>;
}
