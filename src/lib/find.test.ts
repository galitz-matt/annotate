import { describe, expect, test } from "bun:test";
import JSZip from "jszip";
import { sectionText } from "./anchor";
import { annotationsToMarkdown } from "./export";
import { findInDocument, findInText } from "./find";
import { loadEpub } from "./documents/epub";
import { Annotation } from "./types";

describe("findInText", () => {
    test("case-insensitive, offsets index the original text", () => {
        const m = findInText("The Cat saw the cat.", "cat", 3);
        expect(m).toEqual([
            { section: 3, start: 4, end: 7 },
            { section: 3, start: 16, end: 19 },
        ]);
    });
    test("treats the query literally, not as a pattern", () => {
        expect(findInText("a.b a*b axb", "a.b", 0)).toHaveLength(1);
        expect(findInText("(1+1)=2", "(1+1)", 0)).toHaveLength(1);
    });
    test("ignores tiny queries and caps the number of results", () => {
        expect(findInText("aaaa", "a", 0)).toEqual([]);
        expect(findInText("ab ".repeat(50), "ab", 0, 10)).toHaveLength(10);
    });
});

describe("findInDocument", () => {
    test("searches sections in order and reports truncation", async () => {
        const texts = ["one fish", "two fish", "red fish blue fish"];
        const doc = { sectionCount: 3, domText: async (i: number) => texts[i] };
        const { matches, truncated } = await findInDocument(doc, "fish");
        expect(matches.map((m) => m.section)).toEqual([0, 1, 2, 2]);
        expect(truncated).toBe(false);
    });
    test("can be cancelled", async () => {
        const doc = { sectionCount: 3, domText: async () => "fish" };
        let calls = 0;
        const { matches } = await findInDocument(doc, "fish", () => calls++ >= 1);
        expect(matches).toHaveLength(1);
    });
});

describe("EPUB search offsets", () => {
    test("domText matches the text of the rendered chapter, so match offsets line up", async () => {
        const z = new JSZip();
        z.file("META-INF/container.xml", `<container><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>`);
        z.file("c.opf", `<package><metadata xmlns:dc="x"><dc:title>T</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>`);
        z.file("a.xhtml", `<html><body><h1>Whales</h1><p>Whales are <em>large</em> mammals.</p></body></html>`);
        const doc = await loadEpub(await z.generateAsync({ type: "uint8array" }), "x");
        // What the viewer renders:
        const root = document.createElement("div");
        root.innerHTML = doc.chapters[0].html;
        const rendered = sectionText(root);
        expect(await doc.domText(0)).toBe(rendered);
        const [m] = findInText(await doc.domText(0), "large", 0);
        expect(rendered.slice(m.start, m.end)).toBe("large");
    });
});

describe("annotationsToMarkdown", () => {
    const base = { createdAt: 0, updatedAt: 0, note: "", messages: [] };
    const anchor = (section: number, start: number, quote: string) => ({ section, start, end: start + 1, exact: quote, prefix: "", suffix: "", quote });
    const list: Annotation[] = [
        { ...base, id: "2", kind: "ai", anchor: anchor(4, 0, "Second\npassage"), messages: [{ role: "user", text: "Why?" }, { role: "assistant", text: "Because.\nReally." }] },
        { ...base, id: "1", kind: "note", anchor: anchor(1, 5, "First passage"), note: "My thought" },
    ];
    test("is in reading order with quotes, notes and conversations", () => {
        const md = annotationsToMarkdown("Book", list, (s) => `Page ${s + 1}`, new Date("2026-12-02T00:00:00Z"));
        expect(md.indexOf("Page 2")).toBeLessThan(md.indexOf("Page 5"));
        expect(md).toContain("# Annotations: Book");
        expect(md).toContain("_2 annotations, exported 2026-12-02_");
        expect(md).toContain("> First passage");
        expect(md).toContain("**Note:** My thought");
        expect(md).toContain("> Second\n> passage");
        expect(md).toContain("- **You:** Why?");
        expect(md).toContain("- **AI:** Because.\n  Really.");
    });
});
