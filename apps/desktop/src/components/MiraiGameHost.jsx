// Mounted once in the app shell: the game opens from any screen (the /jugar command, five taps on MirAI)
// and its code loads only then.
import { Suspense, lazy } from "react";
import { usePlaying } from "../lib/miraiCostume";

const MiraiGame = lazy(() => import("../app/home/MiraiGame"));

export function MiraiGameHost() {
  const playing = usePlaying();
  if (!playing) return null;
  return <Suspense fallback={null}><MiraiGame open /></Suspense>;
}
