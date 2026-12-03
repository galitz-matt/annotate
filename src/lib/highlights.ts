/** Paints annotation ranges using the CSS Custom Highlight API (styled in App.css via ::highlight). */
export type HighlightSet = { note: Range[]; ai: Range[]; active: Range[]; find: Range[]; "find-current": Range[] };

export function paintHighlights(set: HighlightSet) {
    for (const [name, ranges] of Object.entries(set)) {
        const key = `annot-${name}`;
        if (ranges.length === 0) CSS.highlights.delete(key);
        else CSS.highlights.set(key, new Highlight(...ranges));
    }
}

export function clearHighlights() {
    for (const n of ["note", "ai", "active", "find", "find-current"]) CSS.highlights.delete(`annot-${n}`);
}
