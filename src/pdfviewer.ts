// pdf.js's viewer components read the core library from globalThis.pdfjsLib at import time, so the
// core module must be loaded and published first (import order guarantees "./pdfjs" runs first).
import { PDFJS } from "./pdfjs";
(globalThis as unknown as { pdfjsLib: typeof PDFJS }).pdfjsLib = PDFJS;

import { TextLayerBuilder } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";

export { TextLayerBuilder };
