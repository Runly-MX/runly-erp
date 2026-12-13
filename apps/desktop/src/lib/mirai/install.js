// Installs the v2 renderer into MiraiAvatar. `localStorage["runly.mirai.classic"] = "1"` keeps the classic drawing on a device
// (a kill switch while the new art is reviewed).
import { setMiraiAvatarRenderer } from "@runly/ui";
import { createElement, lazy, Suspense } from "react";

const MiraiCharacter = lazy(() => import("../../components/mirai/MiraiCharacter.jsx").then(module => ({ default: module.MiraiCharacter })));
function DeferredMiraiCharacter(props) {
  return createElement(Suspense, { fallback: null }, createElement(MiraiCharacter, props));
}

export function installMiraiRenderer() {
  let classic = false;
  try { classic = globalThis.localStorage?.getItem("runly.mirai.classic") === "1"; } catch { classic = false; }
  setMiraiAvatarRenderer(classic ? null : DeferredMiraiCharacter);
}
