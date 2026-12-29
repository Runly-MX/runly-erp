import { forwardRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "../lib/utils.js";
import { useDragToDismiss } from "../hooks/useDragToDismiss.js";
import { handleEnterSubmit } from "../hooks/useEnterSubmit.js";
import { useIsMobile } from "../hooks/useIsMobile.js";
import { useKeyboardViewport } from "../hooks/useKeyboardInset.js";
import {
  BOTTOM_SHEET_SURFACE_CLASS,
  BOTTOM_SHEET_STICKY_HEADER_CLASS,
  bottomSheetDragStyle,
  BottomSheetBody,
  BottomSheetHandle,
  BottomSheetDragContext,
  useBottomSheetHeaderDrag,
} from "./bottom-sheet-shared.jsx";
import { BackDismissRoot } from "./back-dismiss-root.jsx";
import { OverlaySurfaceContext } from "./overlay-surface-context.js";

const Dialog = BackDismissRoot;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

const DialogOverlay = forwardRef(function DialogOverlay(
  { className, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={cn(
        "fixed inset-0 z-50 overlay-scrim",
        "data-[state=open]:animate-in data-[state=closed]:animate-out",
        "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
});

const SIZE_CLASSES = {
  sm: "md:max-w-sm",
  md: "md:max-w-lg",
  lg: "md:max-w-xl",
  xl: "md:max-w-2xl",
  "2xl": "md:max-w-3xl",
};

const DialogContent = forwardRef(function DialogContent(
  { className, style, children, size = "md", mobileVariant = "sheet", scrollable = false, onInteractOutside, submitOnEnter = true, onKeyDown, ...props },
  ref,
) {
  const {
    closeRef,
    surfaceRef,
    dragY,
    dragging,
    expanded,
    baseHeight,
    handleDragPointerDown,
    handleDragPointerMove,
    handleDragPointerUp,
  } = useDragToDismiss();
  const isMobile = useIsMobile();
  // The bottom-sheet surface forces `pt-6!` (room under the drag handle), so the
  // desktop modal must restate its top padding as important too. A consumer
  // that lays out its own header/body/footer padding (`p-0`/`md:p-0`) gets 0
  // instead — otherwise its header sat under a doubled ~48px top gap.
  const flush = /(?:^|\s)(?:md:)?p-0(?:\s|$)/.test(className ?? "");
  // Only the mobile bottom sheet follows the keyboard; the desktop/tablet
  // centered modal must keep its own positioning.
  const keyboard = useKeyboardViewport({
    enabled: isMobile && mobileVariant !== "center",
  });

  function setRef(node) {
    surfaceRef(node);
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={setRef}
        aria-describedby={undefined}
        {...props}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (submitOnEnter) handleEnterSubmit(event)
        }}
        onInteractOutside={(event) => {
          if (event.target?.closest?.('[data-sonner-toaster]')) event.preventDefault();
          onInteractOutside?.(event);
        }}
        style={mobileVariant === "center"
          ? style
          : bottomSheetDragStyle({ dragY, dragging, expanded, baseHeight, style, keyboard, mobile: isMobile })}
        className={cn(
          "fixed z-50 glass-overlay shadow-xl focus:outline-none",
          "data-[state=open]:animate-in data-[state=closed]:animate-out",
          "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          // ── Mobile: full-width bottom sheet ──────────────────────────────
          mobileVariant === "center"
            ? [
                "left-4 right-4 top-1/2 w-auto min-h-0 max-h-[calc(100dvh-2rem)]",
                "-translate-y-1/2 overflow-y-auto overscroll-contain rounded-2xl p-5",
                "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 duration-200",
              ]
            : [
                "inset-x-0 bottom-0 w-full max-md:flex max-md:flex-col",
                // min-height / padding / handle room all come from
                // BOTTOM_SHEET_SURFACE_CLASS now (shared with Sheet.jsx).
                BOTTOM_SHEET_SURFACE_CLASS,
                "data-[state=open]:slide-in-from-bottom-full",
                "data-[state=closed]:slide-out-to-bottom-full",
                "duration-300",
              ],
          // ── Desktop md+: centered modal, wider, animations from center ───
          "md:inset-x-auto md:bottom-auto md:min-h-0",
          "md:left-1/2 md:top-1/2",
          "md:-translate-x-1/2 md:-translate-y-1/2",
          "md:w-full md:max-h-[90dvh] md:overflow-y-auto md:overscroll-contain",
          SIZE_CLASSES[size] ?? SIZE_CLASSES.md,
          "md:rounded-2xl md:p-6",
          flush ? "md:pt-0! md:pb-0!" : "md:pt-5!",
          "md:data-[state=open]:slide-in-from-top-2",
          "md:data-[state=closed]:slide-out-to-top-2",
          "md:data-[state=closed]:zoom-out-95 md:data-[state=open]:zoom-in-95",
          "md:duration-200",
          className,
          mobileVariant !== "center" && "max-md:max-w-none",
          scrollable && "flex flex-col overflow-hidden md:overflow-hidden",
        )}
      >
        {/* Drag handle — mobile only; handles swipe-to-dismiss. md:hidden
            because the desktop variant is a centered modal with no handle. */}
        {mobileVariant !== "center" && (
          <div className="md:hidden">
            <BottomSheetHandle
              closeRef={closeRef}
              onPointerDown={handleDragPointerDown}
              onPointerMove={handleDragPointerMove}
              onPointerUp={handleDragPointerUp}
            />
          </div>
        )}
        <OverlaySurfaceContext.Provider value={true}>
          <BottomSheetDragContext.Provider
            value={isMobile && mobileVariant !== "center"
              ? { onPointerDown: handleDragPointerDown, onPointerMove: handleDragPointerMove, onPointerUp: handleDragPointerUp }
              : null}
          >
            {mobileVariant === "center" ? (
              children
            ) : (
              // Only scroll region on mobile; `md:contents` makes it vanish from
              // layout on desktop so the centered modal behaves as before.
              <BottomSheetBody className="md:contents">{children}</BottomSheetBody>
            )}
          </BottomSheetDragContext.Provider>
        </OverlaySurfaceContext.Provider>
        {/* Hidden on the phone bottom sheet: it is dismissed by dragging. */}
        <DialogPrimitive.Close className={cn(mobileVariant !== "center" && "max-md:hidden", "absolute right-3 top-3 z-20 rounded-lg p-2 pointer-coarse:right-1.5 pointer-coarse:top-1.5 pointer-coarse:p-3.5 text-[hsl(var(--muted-foreground))] opacity-70 transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40")}>
          <X className="h-4 w-4" />
          <span className="sr-only">Cerrar</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});

// Standard modal header: tinted icon tile + title/description. Pass `icon` (a
// lucide component) for the house look; children are then the title and
// description. Without `icon` it is the plain stacked header.
const ICON_TONES = {
  primary: "bg-primary/12 text-primary",
  warning: "bg-amber-500/12 text-amber-600 dark:text-amber-400",
  destructive: "bg-[hsl(var(--destructive))]/12 text-[hsl(var(--destructive))]",
};

const DialogHeader = function DialogHeader({ className, icon: Icon = null, tone = "primary", children, ...props }) {
  const drag = useBottomSheetHeaderDrag();
  return (
    <div
      {...drag}
      className={cn(
        "flex shrink-0 flex-col gap-1.5 text-left mb-4 pr-6",
        BOTTOM_SHEET_STICKY_HEADER_CLASS,
        drag?.className,
        // In the phone sheet the gap under the opaque sticky header is padding, so
        // scrolled content never shows between the header and the body. Headers
        // that set their own spacing (flush layouts: mb-0 + pb-3) keep it.
        drag && !/(?:^|\s)(?:mb|pb)-/.test(className ?? "") && "max-md:mb-0 max-md:pb-4",
        className,
      )}
      {...props}
    >
      {Icon ? (
        <div className="flex items-start gap-4">
          <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", ICON_TONES[tone] ?? ICON_TONES.primary)} aria-hidden="true">
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">{children}</div>
        </div>
      ) : (
        children
      )}
    </div>
  );
};

const DialogFooter = function DialogFooter({ className, ...props }) {
  return (
    <div
      data-dialog-footer=""
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end mt-6",
        className,
      )}
      {...props}
    />
  );
};

const DialogTitle = forwardRef(function DialogTitle(
  { className, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Title
      ref={ref}
      className={cn(
        "text-base font-semibold leading-none tracking-tight",
        className,
      )}
      {...props}
    />
  );
});

const DialogDescription = forwardRef(function DialogDescription(
  { className, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Description
      ref={ref}
      className={cn(
        "text-sm text-[hsl(var(--muted-foreground))] wrap-break-word",
        className,
      )}
      {...props}
    />
  );
});

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
