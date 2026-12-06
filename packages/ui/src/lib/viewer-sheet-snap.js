// Positions of the viewer's recognized-text bottom sheet. Pure, so the release logic is testable with node --test.
export const COMPACT_PX = 72;
export const SNAPS = ["compact", "mid", "full"];
export const SNAP_RATIO = { mid: 0.42, full: 0.88 };

// Where the sheet settles when the handle is released: a fast flick moves one position in its direction; otherwise the
// nearest position to the dragged height wins. `velocity` is px/ms, positive = finger moving down.
export function pickSheetSnap({ from, height, parent, velocity = 0 }) {
  if (Math.abs(velocity) > 0.5) {
    const index = SNAPS.indexOf(from) + (velocity < 0 ? 1 : -1);
    return SNAPS[Math.min(SNAPS.length - 1, Math.max(0, index))];
  }
  const positions = { compact: COMPACT_PX, mid: parent * SNAP_RATIO.mid, full: parent * SNAP_RATIO.full };
  return SNAPS.reduce((best, snap) => (Math.abs(positions[snap] - height) < Math.abs(positions[best] - height) ? snap : best), "mid");
}
