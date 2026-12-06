import { useEffect, useRef, useState } from "react";
import { createVisualMachine } from "./visualState.js";

// -> [state, flash]. `base` follows the product ("idle" | "listening" | "thinking"); flash("success" | "error" | "greeting") plays once.
export function useMiraiVisualState(base = "idle") {
  const [state, setState] = useState(base);
  const machine = useRef(null);
  if (!machine.current) machine.current = createVisualMachine({ onChange: setState });
  useEffect(() => { machine.current.setBase(base); }, [base]);
  useEffect(() => () => machine.current.dispose(), []);
  return [state, machine.current.flash];
}
