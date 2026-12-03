import { readFileBytes, sha256Hex } from "../backend";
import { loadEpub } from "./epub";
import { loadPdf } from "./pdf";
import { loadTxt } from "./txt";
import { baseName, kindFromPath, LoadedDoc } from "./types";

export type OpenedDoc = { doc: LoadedDoc; docId: string; path: string };

export async function openDocument(path: string): Promise<OpenedDoc> {
    const kind = kindFromPath(path);
    if (!kind) throw new Error("Unsupported file type. Choose a PDF, EPUB or TXT file.");
    const bytes = await readFileBytes(path);
    // Content hash, so annotations follow the file even if it is moved or renamed.
    const docId = await sha256Hex(bytes);
    const name = baseName(path);
    const doc =
        kind === "pdf" ? await loadPdf(bytes, name) : kind === "epub" ? await loadEpub(bytes, name) : loadTxt(bytes, name);
    return { doc, docId, path };
}
