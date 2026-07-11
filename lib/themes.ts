// Theme model: two orthogonal axes.
//   - mode  (light | dark)  -> owned by next-themes via the `.dark` class.
//   - family (data-palette)  -> owned by the theme picker (this module + ThemePicker.tsx).
// Final look = family x mode. The "subintern" family is the base :root / .dark in
// globals.css (no data-palette attribute); every other family overrides those
// vars via `html.dark[data-palette="x"]` / `html:not(.dark)[data-palette="x"]`.
// Keep the family ids here in sync with the [data-palette] blocks in globals.css.

export type Mode = "light" | "dark";

export interface PaletteFamily {
  /** data-palette value. "subintern" is the base theme and sets NO attribute. */
  id: string;
  /** label shown for the dark variant (dark section of the picker). */
  darkLabel: string;
  /** label shown for the light variant (light section of the picker). */
  lightLabel: string;
}

export const PALETTES: readonly PaletteFamily[] = [
  { id: "subintern", darkLabel: "subintern", lightLabel: "subintern light" },
  { id: "tokyo", darkLabel: "tokyo night", lightLabel: "tokyo day" },
  { id: "catppuccin", darkLabel: "catppuccin", lightLabel: "catppuccin latte" },
  { id: "gruvbox", darkLabel: "gruvbox", lightLabel: "gruvbox light" },
  { id: "rose-pine", darkLabel: "rosé pine", lightLabel: "rosé pine dawn" },
  { id: "nord", darkLabel: "nord", lightLabel: "nord light" },
  { id: "dracula", darkLabel: "dracula", lightLabel: "dracula light" },
  { id: "solarized", darkLabel: "solarized", lightLabel: "solarized light" },
  { id: "kanagawa", darkLabel: "kanagawa", lightLabel: "kanagawa lotus" },
] as const;

export const DEFAULT_PALETTE = "subintern";
export const PALETTE_STORAGE_KEY = "subintern-palette";

/** A single selectable entry in the picker: a (family, mode) pair. */
export interface PaletteEntry {
  familyId: string;
  mode: Mode;
  label: string;
}

/** Flat ordered list of entries — dark section first, then light. */
export const PALETTE_ENTRIES: readonly PaletteEntry[] = [
  ...PALETTES.map((p) => ({ familyId: p.id, mode: "dark" as Mode, label: p.darkLabel })),
  ...PALETTES.map((p) => ({ familyId: p.id, mode: "light" as Mode, label: p.lightLabel })),
];

/** The inline <head> script that applies the saved family before first paint
 *  (next-themes already handles the `.dark` class for mode). Kept dependency-free
 *  and stringified so it can run as a blocking script with no flash. */
export const PALETTE_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem("${PALETTE_STORAGE_KEY}");if(p&&p!=="${DEFAULT_PALETTE}"){document.documentElement.setAttribute("data-palette",p);}}catch(e){}})();`;
