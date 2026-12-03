import { describe, expect, mock, test } from "bun:test";

mock.module("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: async () => null }));

const { appearanceVars, applyAppearance, ACCENTS, HIGHLIGHTS } = await import("./appearance");
const { mergeSettings } = await import("./backend");
const { DEFAULT_APPEARANCE, DEFAULT_UI } = await import("./types");
const { matchesQuery } = await import("../components/Sidebar");

describe("mergeSettings", () => {
    test("settings saved before appearance existed still load, with defaults filled in", () => {
        const old = { provider: "codex", model: "opus", claudePath: "", codexModel: "", codexPath: "", recent: [{ path: "/a.pdf", title: "A", openedAt: 1 }] };
        const s = mergeSettings(old as never);
        expect(s.provider).toBe("codex");
        expect(s.recent).toHaveLength(1);
        expect(s.appearance).toEqual(DEFAULT_APPEARANCE);
        expect(s.ui).toEqual(DEFAULT_UI);
    });
    test("partial appearance keeps the choices made and fills the rest", () => {
        const s = mergeSettings({ appearance: { theme: "dark", accent: "teal" } } as never);
        expect(s.appearance.theme).toBe("dark");
        expect(s.appearance.accent).toBe("teal");
        expect(s.appearance.readerFont).toBe(DEFAULT_APPEARANCE.readerFont);
    });
    test("nothing saved gives defaults", () => {
        expect(mergeSettings(null).ui.sidebarOpen).toBe(true);
    });
});

describe("appearance", () => {
    test("maps choices to CSS variables", () => {
        const v = appearanceVars({ ...DEFAULT_APPEARANCE, accent: "teal", noteColor: "green", readerFont: "mono", readerSize: 20, readerWidth: "wide" });
        expect(v["--accent-l"]).toBe(ACCENTS.find((a) => a.id === "teal")!.light);
        expect(v["--note-base"]).toBe(HIGHLIGHTS.find((h) => h.id === "green")!.light);
        expect(v["--reader-font"]).toContain("monospace");
        expect(v["--reader-size"]).toBe("20px");
        expect(v["--reader-width"]).toBe("64em");
    });
    test("unknown preset ids fall back instead of breaking", () => {
        expect(appearanceVars({ ...DEFAULT_APPEARANCE, accent: "nope" })["--accent-l"]).toBe(ACCENTS[0].light);
    });
    test("applies theme and variables to the root element", () => {
        const root = document.createElement("html");
        applyAppearance({ ...DEFAULT_APPEARANCE, theme: "dark", readerSize: 22 }, root);
        expect(root.dataset.theme).toBe("dark");
        expect(root.style.getPropertyValue("--reader-size")).toBe("22px");
        expect(root.dataset.pageStyle).toBe("normal");
    });
});

describe("annotation search", () => {
    const base = { createdAt: 0, updatedAt: 0, id: "1" };
    const a = {
        ...base,
        kind: "ai" as const,
        note: "",
        messages: [{ role: "user" as const, text: "What is a sacred myth?" }],
        anchor: { section: 0, start: 0, end: 1, exact: "x", prefix: "", suffix: "", quote: "There is no future in a sacred myth" },
    };
    test("finds text in the passage, the conversation and the page label", () => {
        expect(matchesQuery(a, "Page 14", "FUTURE")).toBe(true);
        expect(matchesQuery(a, "Page 14", "what is a")).toBe(true);
        expect(matchesQuery(a, "Page 14", "page 14")).toBe(true);
        expect(matchesQuery(a, "Page 14", "darwin")).toBe(false);
        expect(matchesQuery(a, "Page 14", "   ")).toBe(true);
    });
});
