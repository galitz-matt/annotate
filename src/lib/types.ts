export type DocKind = "pdf" | "epub" | "txt";

/** Locates a passage inside a document. Offsets index into the section's DOM text. */
export type Anchor = {
    section: number;
    start: number;
    end: number;
    /** Exact text at [start, end) in the section's DOM text (used to re-find it if offsets drift). */
    exact: string;
    prefix: string;
    suffix: string;
    /** Human-readable version of the passage (line breaks normalised). */
    quote: string;
};

export type ChatMessage = {
    role: "user" | "assistant";
    text: string;
};

export type Annotation = {
    id: string;
    kind: "note" | "ai";
    anchor: Anchor;
    /** kind === "note" */
    note: string;
    /** kind === "ai" */
    messages: ChatMessage[];
    createdAt: number;
    updatedAt: number;
};

export type DocStore = {
    version: 1;
    path: string;
    title: string;
    annotations: Annotation[];
    lastSection?: number;
};

export type Provider = "claude" | "codex";

export type Theme = "system" | "light" | "dark";
export type ReaderFont = "serif" | "sans" | "mono";
export type ReaderWidth = "narrow" | "medium" | "wide";
export type PageStyle = "normal" | "dark" | "sepia";

export type Appearance = {
    theme: Theme;
    /** Preset ids, see lib/appearance.ts */
    accent: string;
    noteColor: string;
    aiColor: string;
    /** Typography for EPUB and text files. */
    readerFont: ReaderFont;
    /** Base font size in px. */
    readerSize: number;
    readerWidth: ReaderWidth;
    /** How PDF pages are tinted. */
    pageStyle: PageStyle;
};

export type UiPrefs = {
    sidebarOpen: boolean;
    sidebarWidth: number;
};

export const DEFAULT_APPEARANCE: Appearance = {
    theme: "system",
    accent: "blue",
    noteColor: "yellow",
    aiColor: "purple",
    readerFont: "serif",
    readerSize: 18,
    readerWidth: "medium",
    pageStyle: "normal",
};

export const DEFAULT_UI: UiPrefs = { sidebarOpen: true, sidebarWidth: 360 };

export type Settings = {
    /** Which CLI Ask AI runs: the user's Claude Code login or their ChatGPT login via Codex. */
    provider: Provider;
    /** Claude Code CLI model alias (sonnet, opus, haiku, ...). */
    model: string;
    /** Optional absolute path to the claude executable. */
    claudePath: string;
    /** Codex model; blank uses the account's default. */
    codexModel: string;
    /** Optional absolute path to the codex executable. */
    codexPath: string;
    recent: { path: string; title: string; openedAt: number }[];
    appearance: Appearance;
    ui: UiPrefs;
};

export const DEFAULT_MODEL = "sonnet";
