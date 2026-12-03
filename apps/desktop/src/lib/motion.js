// Runly Motion: shared timing tokens and variants for `motion/react` (already in
// the shell bundle through the command palette). Only transform and opacity are
// animated, so the compositor does the work. Wrap a surface in
// <MotionConfig reducedMotion="user"> and these drop their movement for people
// who ask the OS for reduced motion; opacity changes remain.

// Seconds. feedback < micro < component < view.
export const DURATION = { feedback: 0.1, micro: 0.15, component: 0.22, view: 0.28 };

export const EASE = {
  out: [0.22, 1, 0.36, 1], // entering: fast start, soft landing
  in: [0.4, 0, 1, 1], // leaving
  inOut: [0.65, 0, 0.35, 1],
};

// Pixels.
export const SHIFT = { sm: 4, md: 8, lg: 16 };

export const STAGGER = 0.045;

// Indicators that track a selection (view tabs, the selected result row).
export const SPRING_SNAP = { type: "spring", stiffness: 520, damping: 40, mass: 0.7 };

export const fadeRise = {
  hidden: { opacity: 0, y: SHIFT.md },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.view, ease: EASE.out } },
};

export function staggerChildren(delayChildren = 0) {
  return { hidden: {}, show: { transition: { staggerChildren: STAGGER, delayChildren } } };
}

// View switch: the new view slides in from the side of the tab that was picked.
export const viewSlide = {
  enter: (dir) => ({ opacity: 0, x: dir * SHIFT.lg }),
  center: { opacity: 1, x: 0, transition: { duration: DURATION.component, ease: EASE.out } },
  exit: (dir) => ({ opacity: 0, x: dir * -SHIFT.sm, transition: { duration: 0.09, ease: EASE.in } }),
};

// Elements that move because the layout around them changed (FLIP, transform only).
export const LAYOUT_GLIDE = { duration: DURATION.component, ease: EASE.out };

export const panelPop = (fromBelow) => ({
  initial: { opacity: 0, y: fromBelow ? SHIFT.sm : -SHIFT.sm, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: DURATION.micro, ease: EASE.out } },
  exit: { opacity: 0, y: fromBelow ? SHIFT.sm : -SHIFT.sm, scale: 0.99, transition: { duration: DURATION.feedback, ease: EASE.in } },
});
