// Registry of the MirAI turns being awaited (logic and rules in miraiTurnsCore.js).
import { runly, getActiveCompanyId } from "./runly";
import { createMiraiTurns } from "./miraiTurnsCore.js";

const registry = createMiraiTurns({ cancel: (...a) => runly.chat.mirai.cancelTurn(...a), getCompany: getActiveCompanyId });
export const trackMiraiTurn = registry.track;
export const untrackMiraiTurn = registry.untrack;
export const cancelTrackedMiraiTurns = registry.cancelAll;
