import { PDFJS } from "../../pdfjs";
import { PageSize, PdfDoc } from "./types";

/** Page boxes are cheap to read (~10ms for hundreds of pages), so measure them all before showing the document. */
async function measurePages(pdf: PDFJS.PDFDocumentProxy): Promise<PageSize[]> {
    const sizes: PageSize[] = new Array(pdf.numPages);
    let next = 0;
    await Promise.all(
        Array.from({ length: 8 }, async () => {
            for (let i = next++; i < pdf.numPages; i = next++) {
                const v = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
                sizes[i] = { width: v.width, height: v.height };
            }
        })
    );
    return sizes;
}

export async function loadPdf(bytes: Uint8Array, fallbackTitle: string): Promise<PdfDoc> {
    // pdf.js transfers the buffer to its worker, so hand it a copy.
    const pdf = await PDFJS.getDocument({ data: bytes.slice() }).promise;
    let title = fallbackTitle;
    try {
        const meta = await pdf.getMetadata();
        const t = (meta.info as { Title?: string })?.Title;
        if (t && t.trim()) title = t.trim();
    } catch {
        /* metadata is optional */
    }
    const pageSizes = await measurePages(pdf);
    const cache = new Map<number, Promise<string>>();
    const domCache = new Map<number, Promise<string>>();
    return {
        kind: "pdf",
        title,
        pdf,
        pageSizes,
        sectionCount: pdf.numPages,
        sectionLabel: (i) => `Page ${i + 1}`,
        // Un-normalised items, matching what pdf.js's text layer puts in the DOM.
        domText: (i) => {
            let p = domCache.get(i);
            if (!p) {
                p = pdf
                    .getPage(i + 1)
                    .then((page) => page.getTextContent({ disableNormalization: true }))
                    .then((tc) => tc.items.map((it) => ("str" in it ? it.str : "")).join(""));
                domCache.set(i, p);
            }
            return p;
        },
        sectionText: (i) => {
            let p = cache.get(i);
            if (!p) {
                p = pdf
                    .getPage(i + 1)
                    .then((page) => page.getTextContent())
                    .then((tc) =>
                        tc.items
                            .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
                            .join("")
                    );
                cache.set(i, p);
            }
            return p;
        },
    };
}
