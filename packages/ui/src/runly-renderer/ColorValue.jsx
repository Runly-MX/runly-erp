import { colorName } from "../lib/color-name.js";
import { resolveColorHex } from "./runly-form-utils.js";

// Swatch plus name; a stored hex is read as a Spanish colour name (hex in the tooltip).
export function ColorValue({ value }) {
  const text = String(value);
  const hex = resolveColorHex(text);
  const name = text.startsWith("#") ? (colorName(text) ?? text) : text;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5" title={hex ?? undefined}>
      {hex ? (
        <span
          className="inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-[hsl(var(--border))]"
          style={{ backgroundColor: hex }}
          aria-hidden="true"
        />
      ) : null}
      <span className="truncate">{name}</span>
    </span>
  );
}
