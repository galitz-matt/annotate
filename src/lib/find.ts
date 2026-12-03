import type { LoadedDoc } from "./documents/types";

export type FindMatch = { section: number; start: number; end: number };

export const MIN_QUERY = 2;
export const MAX_MATCHES = 1000;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive occurrences of `query` in `text`; offsets index the original text. */
export function findInText(text: string, query: string, section: number, limit = MAX_MATCHES): FindMatch[] {
    const q = query.trim();
    if (q.length < MIN_QUERY) return [];
    const re = new RegExp(escapeRegExp(q), "gi");
    const out: FindMatch[] = [];
    for (let m = re.exec(text); m && out.length < limit; m = re.exec(text)) {
        out.push({ section, start: m.index, end: m.index + m[0].length });
    }
    return out;
}

/**
 * Searches every section, in order. Uses each section's DOM-consistent text (what the rendered page
 * contains), so match offsets can be turned straight into highlight ranges.
 */
export async function findInDocument(
    doc: Pick<LoadedDoc, "sectionCount" | "domText">,
    query: string,
    isCancelled: () => boolean = () => false,
    onProgress?: (done: number, total: number) => void
): Promise<{ matches: FindMatch[]; truncated: boolean }> {
    const matches: FindMatch[] = [];
    if (query.trim().length < MIN_QUERY) return { matches, truncated: false };
    for (let i = 0; i < doc.sectionCount; i++) {
        if (isCancelled()) break;
        const text = await doc.domText(i);
        matches.push(...findInText(text, query, i, MAX_MATCHES - matches.length));
        onProgress?.(i + 1, doc.sectionCount);
        if (matches.length >= MAX_MATCHES) return { matches, truncated: true };
    }
    return { matches, truncated: false };
}
