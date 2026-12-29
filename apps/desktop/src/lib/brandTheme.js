import { adjustLightness, hexToRgb, hslToCss, pickForeground, rgbToHsl, solidFill, strictFill, textOnDark, textOnLight } from "@runly/core/brand-colors";

export { deriveBrandVars, textOnDark } from "@runly/core/brand-colors";

// Modules whose screens passed a contrast review with the strict foreground (see pickForeground).
export const AA_FOREGROUND_MODULES = new Set(["runly.catalog", "runly.pos"]);

export function applyBrandTheme(primaryColor, { strictContrast = false } = {}) {
  const root = document.documentElement;
  const official = hexToRgb(primaryColor || "#0A7BFF") || hexToRgb("#0A7BFF");
  const rgb = strictContrast ? strictFill(official) : official;
  const hsl = rgbToHsl(rgb);
  const hover = adjustLightness(hsl, -8);

  // Dark-mode-safe variant: readable (4.5:1) on dark surfaces regardless of the module's color.
  const darkHsl = textOnDark(hsl);

  root.style.setProperty(
    "--brand-primary",
    `#${((rgb.r << 16) | (rgb.g << 8) | rgb.b).toString(16).padStart(6, "0")}`,
  );
  root.style.setProperty("--brand-primary-on-dark", hslToCss(darkHsl));
  root.style.setProperty("--brand-primary-hover", hslToCss(hover));
  root.style.setProperty("--brand-primary-foreground", pickForeground(rgb, { strict: strictContrast }));
  root.style.setProperty("--brand-solid", solidFill(rgb, pickForeground(rgb, { strict: strictContrast })));
  root.style.setProperty("--brand-primary-text", textOnLight(hsl));
  root.style.setProperty("--ring", `${hsl.h} ${hsl.s}% ${hsl.l}%`);
  root.style.setProperty(
    "--glass-tint",
    `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.10)`,
  );
  root.style.setProperty(
    "--glass-glow",
    `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.30)`,
  );
  root.style.setProperty(
    "--brand-soft",
    `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.08)`,
  );
}
