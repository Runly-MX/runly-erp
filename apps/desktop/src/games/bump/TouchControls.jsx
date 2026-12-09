// On-screen controls: analog joystick (left) and Bump / Brace (right). Every target is at least 44 x 44 CSS px (L2); the
// joystick zone is larger than its drawing so a thumb landing off-centre still catches it. Pointer capture keeps a drag
// alive outside the zone; release, cancel and lost capture always zero the input.
import { useRef, useState } from "react";
import { INPUT } from "../../../../shared/games/bump/constants.js";
import { stickVector } from "./controls.js";

const BASE = 120;

export default function TouchControls({ controls, disabled }) {
  const zone = useRef(null);
  const [knob, setKnob] = useState([0, 0]);
  const [held, setHeld] = useState({ bump: false, brace: false });

  const moveTo = (e) => {
    const r = zone.current.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    controls.stick = stickVector(dx, dy, BASE / 2);
    const l = Math.sqrt(dx * dx + dy * dy), max = BASE / 2;
    setKnob(l > max ? [(dx / l) * max, (dy / l) * max] : [dx, dy]);
  };
  const end = () => { controls.stick = [0, 0]; setKnob([0, 0]); };

  const button = (kind, label, hint, className) => ({
    type: "button",
    "aria-label": `${label} (${hint})`,
    "aria-pressed": held[kind],
    disabled,
    className: `bump-action ${className} ${held[kind] ? "bump-action-held" : ""}`,
    onPointerDown: (e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); controls.touch[kind] = true; controls.pulse |= kind === "bump" ? INPUT.BUMP : INPUT.BRACE; setHeld((h) => ({ ...h, [kind]: true })); },
    onPointerUp: () => { controls.touch[kind] = false; setHeld((h) => ({ ...h, [kind]: false })); },
    onPointerCancel: () => { controls.touch[kind] = false; setHeld((h) => ({ ...h, [kind]: false })); },
    onLostPointerCapture: () => { controls.touch[kind] = false; setHeld((h) => ({ ...h, [kind]: false })); },
    // Keyboard activation of the button (detail 0): one press for one frame.
    onClick: (e) => { if (e.detail === 0) controls.pulse |= kind === "bump" ? INPUT.BUMP : INPUT.BRACE; },
    onContextMenu: (e) => e.preventDefault(),
  });

  return (
    <div className="bump-touch pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between" data-testid="bump-touch">
      <div
        ref={zone}
        role="slider"
        aria-label="Joystick de movimiento"
        aria-valuetext={knob[0] || knob[1] ? "En movimiento" : "Quieto"}
        aria-valuenow={0}
        tabIndex={-1}
        className="bump-stick pointer-events-auto relative"
        data-testid="bump-stick"
        onPointerDown={(e) => { if (disabled) return; e.preventDefault(); zone.current.setPointerCapture?.(e.pointerId); moveTo(e); }}
        onPointerMove={(e) => { if (zone.current.hasPointerCapture?.(e.pointerId)) moveTo(e); }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <span className="bump-stick-base" aria-hidden />
        <span className="bump-stick-knob" aria-hidden style={{ transform: `translate(calc(-50% + ${knob[0]}px), calc(-50% + ${knob[1]}px))` }} />
      </div>
      <div className="pointer-events-auto flex items-end gap-3">
        <button {...button("brace", "Brace", "E o Mayús", "bump-action-brace")} data-testid="bump-brace">Brace</button>
        <button {...button("bump", "Bump", "Espacio", "bump-action-bump")} data-testid="bump-bump">Bump</button>
      </div>
    </div>
  );
}
