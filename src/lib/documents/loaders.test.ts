import { describe, expect, test } from "bun:test";
import JSZip from "jszip";
import { loadEpub } from "./epub";
import { loadTxt } from "./txt";
import { TextIndex } from "../search";

async function makeEpub() {
    const z = new JSZip();
    z.file("mimetype", "application/epub+zip");
    z.file("META-INF/container.xml", `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    z.file("OEBPS/content.opf", `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test Book</dc:title></metadata><manifest><item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`);
    z.file("OEBPS/text/c1.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>One</h1><p onclick="x()">Whales are <a href="javascript:evil()">large</a> mammals.</p><script>bad()</script></body></html>`);
    z.file("OEBPS/text/c2.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Two</h2><p>Krill is what whales eat.</p></body></html>`);
    return z.generateAsync({ type: "uint8array" });
}

describe("loaders", () => {
    test("epub: spine order, title, sanitising", async () => {
        const doc = await loadEpub(await makeEpub(), "fallback");
        expect(doc.title).toBe("Test Book");
        expect(doc.sectionCount).toBe(2);
        expect(doc.chapters[0].html).not.toContain("script");
        expect(doc.chapters[0].html).not.toContain("onclick");
        expect(doc.chapters[0].html).not.toContain("href");
        expect(await doc.sectionText(1)).toContain("Krill");
    });

    test("txt: chunks cover the whole text with no loss", () => {
        const text = Array.from({ length: 400 }, (_, i) => `Paragraph ${i} ` + "word ".repeat(30)).join("\n\n");
        const doc = loadTxt(new TextEncoder().encode(text), "t");
        expect(doc.chunks.length).toBeGreaterThan(3);
        expect(doc.chunks.join("")).toBe(text.replace(/\r\n?/g, "\n"));
    });

    test("search finds the relevant section", async () => {
        const doc = await loadEpub(await makeEpub(), "x");
        const hits = await new TextIndex(doc).search("what do whales eat krill", 2);
        expect(hits[0].section).toBe(1);
    });
});
