import { create } from "zustand";

// Layering contract between screen-owned bottom chrome and the global floating
// launchers (chat bubble, MirAI edge tab), instead of raising z-indexes:
// - bottomReserve: px a screen's fixed bottom bar takes (Home dock on phones);
//   floating launchers keep their bottom edge above it.
// - floatingSuspended: a screen surface is using the whole viewport (the Home
//   composer's results on a phone); launchers step aside until it closes.
// - floatingEdge: side the chat bubble is docked on; screens with controls on that side of a
//   phone-width surface move them to the other side instead of fighting the bubble.
// - miraiInScreen: the screen offers its own MirAI button, so the edge tab
//   would only duplicate it (and cover content on narrow phones).
export const useShellLayoutStore = create((set) => ({
  bottomReserve: 0,
  floatingSuspended: false,
  miraiInScreen: false,
  floatingEdge: "right",
  setFloatingEdge: (floatingEdge) => set((s) => (s.floatingEdge === floatingEdge ? s : { floatingEdge })),
  setBottomReserve: (bottomReserve) => set((s) => (s.bottomReserve === bottomReserve ? s : { bottomReserve })),
  setFloatingSuspended: (floatingSuspended) => set((s) => (s.floatingSuspended === floatingSuspended ? s : { floatingSuspended })),
  setMiraiInScreen: (miraiInScreen) => set((s) => (s.miraiInScreen === miraiInScreen ? s : { miraiInScreen })),
}));
