import { Appearance, ReaderFont, ReaderWidth } from "./types";

export type Swatch = { id: string; name: string; light: string; dark: string };

/** Accent presets: a stronger shade for light mode, a lighter one for dark mode. */
export const ACCENTS: Swatch[] = [
    { id: "blue", name: "Blue", light: "#3b6fd4", dark: "#6b97f0" },
    { id: "indigo", name: "Indigo", light: "#5b4bd6", dark: "#8f82ff" },
    { id: "teal", name: "Teal", light: "#0f8a86", dark: "#3cc4bd" },
    { id: "green", name: "Green", light: "#2c8a4a", dark: "#5cc27c" },
    { id: "orange", name: "Orange", light: "#cf5f22", dark: "#ff9a5c" },
    { id: "pink", name: "Pink", light: "#c2377a", dark: "#f06fa6" },
];

/** Highlight presets (single colour; alpha is applied in CSS). */
export const HIGHLIGHTS: Swatch[] = [
    { id: "yellow", name: "Yellow", light: "#ffd60a", dark: "#ffd60a" },
    { id: "green", name: "Green", light: "#34c759", dark: "#34c759" },
    { id: "blue", name: "Blue", light: "#4f9dff", dark: "#4f9dff" },
    { id: "purple", name: "Purple", light: "#8c8cff", dark: "#8c8cff" },
    { id: "pink", name: "Pink", light: "#ff6fa8", dark: "#ff6fa8" },
    { id: "orange", name: "Orange", light: "#ff9f0a", dark: "#ff9f0a" },
];

export const READER_FONTS: Record<ReaderFont, { label: string; stack: string }> = {
    serif: { label: "Serif", stack: '"Iowan Old Style", "Palatino", Georgia, serif' },
    sans: { label: "Sans", stack: '-apple-system, BlinkMacSystemFont, "SF Pro Text", Helvetica, Arial, sans-serif' },
    mono: { label: "Mono", stack: 'ui-monospace, "SF Mono", Menlo, monospace' },
};

export const READER_WIDTHS: Record<ReaderWidth, { label: string; em: number }> = {
    narrow: { label: "Narrow", em: 34 },
    medium: { label: "Medium", em: 46 },
    wide: { label: "Wide", em: 64 },
};

export const READER_SIZE_RANGE = { min: 13, max: 28 };

const find = (list: Swatch[], id: string) => list.find((s) => s.id === id) ?? list[0];

/** CSS custom properties for an appearance; applied to <html> so every component picks them up. */
export function appearanceVars(a: Appearance): Record<string, string> {
    const accent = find(ACCENTS, a.accent);
    return {
        "--accent-l": accent.light,
        "--accent-d": accent.dark,
        "--note-base": find(HIGHLIGHTS, a.noteColor).light,
        "--ai-base": find(HIGHLIGHTS, a.aiColor).light,
        "--reader-font": READER_FONTS[a.readerFont].stack,
        "--reader-size": `${a.readerSize}px`,
        "--reader-width": `${READER_WIDTHS[a.readerWidth].em}em`,
    };
}

export function applyAppearance(a: Appearance, root: HTMLElement = document.documentElement) {
    root.dataset.theme = a.theme;
    root.dataset.pageStyle = a.pageStyle;
    for (const [k, v] of Object.entries(appearanceVars(a))) root.style.setProperty(k, v);
}
