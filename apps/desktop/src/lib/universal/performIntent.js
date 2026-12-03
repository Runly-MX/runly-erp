// Runs an intent picked from the universal input. Every branch is a closed,
// known action: a fixed route of an installed module, a registered quick action,
// a prefilled editor, or opening MirAI without sending. Never a typed route.
import { toast } from "sonner";
import { runly } from "../runly";
import { moduleLaunchTarget } from "../commandPalette";
import { QUICK_ACTIONS } from "../quickActionRegistry";
import { useQuickNoteStore } from "../../modules/runly.notes/quick/quickNoteStore";
import { openMiraiSidebar } from "../../modules/runly.chat/lib/miraiPageContext";

export function performIntent(item, { navigate, modules, token }) {
  const { action, text = "" } = item;
  const module = modules.find((m) => m.key === action.moduleKey);
  if (action.type === "mirai") {
    openMiraiSidebar(text);
    return;
  }
  if (!module) {
    toast.error("No tienes acceso a este módulo.");
    return;
  }
  if (action.type === "draft-note") {
    useQuickNoteStore.getState().openWithDraft(text);
  } else if (action.type === "draft-task") {
    const params = new URLSearchParams({ open: "new-task" });
    if (text) params.set("title", text.slice(0, 200));
    navigate(`${moduleLaunchTarget(module)}?${params}`);
  } else if (action.type === "quick") {
    const quick = QUICK_ACTIONS.find((qa) => qa.moduleKey === module.key && qa.id === action.quickId);
    if (quick) quick.run({ navigate });
  } else if (action.type === "message-user") {
    // Explicit pick only. Direct conversations are idempotent server-side and the
    // server checks the person belongs to the active company.
    runly.chat
      .createConversation({ type: "direct", memberUserIds: [action.userId] }, token)
      .then((res) => {
        if (res?.data?.id) navigate(`/app/m/runly.chat/chat/inbox/${res.data.id}`);
      })
      .catch(() => toast.error("No se pudo abrir la conversación."));
  } else if (action.type === "open" || action.type === "unread") {
    navigate(action.path ? `/app/m/${module.key}${action.path}` : moduleLaunchTarget(module));
  }
}
