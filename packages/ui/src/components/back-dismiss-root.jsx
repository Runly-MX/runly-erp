import { useCallback, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { overlayHistoryEnabled, registerOverlay } from "../lib/overlayHistory.js";

// Radix dialog root that also closes on the system back gesture (touch/phone).
// Shared by Dialog and Sheet so every modal in the platform behaves the same.
// `rearm`: change it after a back gesture the owner handled without closing (a game that pauses instead) to claim a new
// history entry, so the next back gesture is caught too instead of leaving the page.
export function BackDismissRoot({ open: openProp, defaultOpen = false, onOpenChange, rearm, ...props }) {
  const controlled = openProp !== undefined;
  const [inner, setInner] = useState(defaultOpen);
  const open = controlled ? openProp : inner;

  const handleOpenChange = useCallback(
    (value) => {
      if (!controlled) setInner(value);
      onOpenChange?.(value);
    },
    [controlled, onOpenChange],
  );
  const handleRef = useRef(handleOpenChange);
  handleRef.current = handleOpenChange;

  useEffect(() => {
    if (!open || !overlayHistoryEnabled()) return undefined;
    return registerOverlay(() => handleRef.current(false));
  }, [open, rearm]);

  return <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange} {...props} />;
}
