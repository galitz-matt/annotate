import { PDFJS } from "../../pdfjs";
import { PdfDoc } from "./types";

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
    const cache = new Map<number, Promise<string>>();
    return {
        kind: "pdf",
        title,
        pdf,
        sectionCount: pdf.numPages,
        sectionLabel: (i) => `Page ${i + 1}`,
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
