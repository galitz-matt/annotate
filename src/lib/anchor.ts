import { Anchor } from "./types";

/*
 * Anchors are stored as character offsets into a section's DOM text (the concatenation of
 * every text node under the section root, in document order). This works identically for
 * PDF text layers, EPUB chapters and plain text, and is exactly what a DOM Range gives us.
 */

const CONTEXT = 40;

function textNodes(root: Node): Text[] {
    const out: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
    return out;
}

export function sectionText(root: Node): string {
    return textNodes(root)
        .map((n) => n.data)
        .join("");
}

/** Offset of (node, offset) within root's text. */
function offsetOf(root: Node, node: Node, offset: number): number {
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(node, offset);
    // Range.toString() concatenates text nodes only, matching sectionText().
    return pre.toString().length;
}

const BLOCK = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "TR", "PRE", "SECTION", "BR"]);

/** Readable text for a range: block boundaries and PDF line breaks become spaces/newlines. */
export function readableText(range: Range): string {
    const frag = range.cloneContents();
    let out = "";
    const visit = (n: Node) => {
        if (n.nodeType === Node.TEXT_NODE) out += (n as Text).data;
        else if (n.nodeType === Node.ELEMENT_NODE) {
            const el = n as Element;
            if (el.tagName === "BR") out += " ";
            n.childNodes.forEach(visit);
            if (BLOCK.has(el.tagName) && el.tagName !== "BR") out += "\n";
        }
    };
    frag.childNodes.forEach(visit);
    return out.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function anchorFromRange(range: Range, root: Node, section: number): Anchor | null {
    // Clamp the range to this section.
    const r = range.cloneRange();
    if (!root.contains(r.startContainer)) return null;
    if (!root.contains(r.endContainer)) r.setEnd(root, root.childNodes.length);

    const text = sectionText(root);
    const start = offsetOf(root, r.startContainer, r.startOffset);
    const end = offsetOf(root, r.endContainer, r.endOffset);
    if (end <= start) return null;
    const exact = text.slice(start, end);
    if (!exact.trim()) return null;

    return {
        section,
        start,
        end,
        exact,
        prefix: text.slice(Math.max(0, start - CONTEXT), start),
        suffix: text.slice(end, end + CONTEXT),
        quote: readableText(r) || exact.trim(),
    };
}

/** Re-find an anchor in the section text; returns corrected offsets or null if the passage is gone. */
export function resolveOffsets(text: string, a: Anchor): { start: number; end: number } | null {
    if (text.slice(a.start, a.end) === a.exact) return { start: a.start, end: a.end };
    let best: { start: number; score: number } | null = null;
    let from = 0;
    for (;;) {
        const i = text.indexOf(a.exact, from);
        if (i < 0) break;
        let score = 0;
        for (let k = 1; k <= a.prefix.length && text[i - k] === a.prefix[a.prefix.length - k]; k++) score++;
        for (let k = 0; k < a.suffix.length && text[i + a.exact.length + k] === a.suffix[k]; k++) score++;
        if (!best || score > best.score) best = { start: i, score };
        from = i + 1;
    }
    return best ? { start: best.start, end: best.start + a.exact.length } : null;
}

export function rangeFromOffsets(root: Node, start: number, end: number): Range | null {
    let pos = 0;
    const range = document.createRange();
    let startSet = false;
    for (const n of textNodes(root)) {
        const len = n.data.length;
        if (!startSet && start < pos + len) {
            range.setStart(n, start - pos);
            startSet = true;
        }
        if (startSet && end <= pos + len) {
            range.setEnd(n, end - pos);
            return range;
        }
        pos += len;
    }
    return null;
}

/** Character offset in `root` for a viewport point, via the browser's caret hit-testing. */
export function offsetAtPoint(root: Node, x: number, y: number): number | null {
    const doc = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    let node: Node | null = null;
    let offset = 0;
    const pos = doc.caretPositionFromPoint?.(x, y);
    if (pos) {
        node = pos.offsetNode;
        offset = pos.offset;
    } else {
        const r = doc.caretRangeFromPoint?.(x, y);
        if (r) {
            node = r.startContainer;
            offset = r.startOffset;
        }
    }
    if (!node || !root.contains(node)) return null;
    return offsetOf(root, node, offset);
}
