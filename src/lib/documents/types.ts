import type { PDFJS } from "../../pdfjs";
import { DocKind } from "../types";

type Base = {
    title: string;
    sectionCount: number;
    sectionLabel: (index: number) => string;
    /** Plain text of a section for the AI (line breaks preserved). */
    sectionText: (index: number) => Promise<string>;
    /**
     * The section's text exactly as it ends up in the rendered DOM (no line breaks inserted), so
     * offsets into it match anchors and highlight ranges. Used by search.
     */
    domText: (index: number) => Promise<string>;
};

export type PageSize = { width: number; height: number };

/** pageSizes are displayed sizes (rotation applied) at scale 1, measured up front so layout never shifts. */
export type PdfDoc = Base & { kind: "pdf"; pdf: PDFJS.PDFDocumentProxy; pageSizes: PageSize[] };
export type EpubDoc = Base & { kind: "epub"; chapters: { title: string; html: string }[] };
export type TxtDoc = Base & { kind: "txt"; chunks: string[] };
export type LoadedDoc = PdfDoc | EpubDoc | TxtDoc;

export function kindFromPath(path: string): DocKind | null {
    const ext = path.split(".").pop()?.toLowerCase();
    return ext === "pdf" || ext === "epub" ? ext : ext === "txt" || ext === "text" || ext === "md" ? "txt" : null;
}

export function baseName(path: string): string {
    const file = path.split(/[\\/]/).pop() ?? path;
    return file.replace(/\.[^.]+$/, "");
}
