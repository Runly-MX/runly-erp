import { create } from "zustand";

// Ctrl+K / Cmd+K (the K key regardless of keyboard case/layout state).
export function isCommandShortcut(e) {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === "k";
}

// `homeFocus`: set while the Home composer is on screen. Every "open the palette"
// entry point (Ctrl+K, the top bar, the corner menu) then focuses the composer,
// which runs the same resolver, instead of opening a second search on top of it.
export const useCommandStore = create((set, get) => ({
  isOpen: false,
  homeFocus: null,
  openCommand: () => {
    const focus = get().homeFocus;
    if (focus) focus();
    else set({ isOpen: true });
  },
  closeCommand: () => set({ isOpen: false }),
  setHomeFocus: (fn) => set({ homeFocus: fn }),
}));
