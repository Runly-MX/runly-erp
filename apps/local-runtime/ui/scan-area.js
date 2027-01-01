// The reading area of the camera scanner, without DOM so it can be tested (scripts/scan-area.test.mjs): only what is inside the frame drawn on screen is
// read, and a code counts once per presentation.
(function (factory) { globalThis.runlyScanArea = factory() })(() => {
  /** Frame on screen -> rectangle in the pixels of a video shown with object-fit: cover inside `box` (both in CSS pixels). */
  function crop(vw, vh, box, frame) {
    const k = Math.max(box.width / vw, box.height / vh)
    const left = box.left - (vw * k - box.width) / 2, top = box.top - (vh * k - box.height) / 2
    const x = Math.max(0, (frame.left - left) / k), y = Math.max(0, (frame.top - top) / k)
    return { x: Math.round(x), y: Math.round(y), w: Math.round(Math.min(vw - x, frame.width / k)), h: Math.round(Math.min(vh - y, frame.height / k)) }
  }
  /** Several codes inside the frame: the one nearest to its centre. */
  function nearest(hits, w, h) {
    const far = ({ boundingBox: b }) => (b ? Math.hypot(b.x + b.width / 2 - w / 2, b.y + b.height / 2 - h / 2) : Infinity)
    return hits.filter((c) => c.rawValue).sort((a, b) => far(a) - far(b))[0] ?? null
  }
  /** A read needs the same value twice (a blurred bar code can decode wrong once). A code that stays in the frame is not
   *  added again: it has to leave it for `gone` ms first. */
  function gate(gone = 1000) {
    let maybe = '', held = '', heldAt = 0
    return (raw, now) => {
      if (held && now - heldAt > gone) held = ''
      if (!raw) return null
      if (raw === held) { heldAt = now; maybe = ''; return null }
      if (raw !== maybe) { maybe = raw; return null }
      maybe = ''; held = raw; heldAt = now
      return raw
    }
  }
  return { crop, nearest, gate }
})
