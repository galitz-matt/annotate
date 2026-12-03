import { TxtDoc } from "./types";

const CHUNK = 6000;

/** Splits on paragraph boundaries so sections stay small without cutting sentences mid-paragraph. */
export function loadTxt(bytes: Uint8Array, title: string): TxtDoc {
    const text = new TextDecoder("utf-8").decode(bytes).replace(/\r\n?/g, "\n");
    const chunks: string[] = [];
    let cur = "";
    for (const para of text.split(/(?<=\n\n)/)) {
        if (cur.length + para.length > CHUNK && cur) {
            chunks.push(cur);
            cur = "";
        }
        // A single huge paragraph is split hard.
        let p = para;
        while (p.length > CHUNK * 2) {
            chunks.push(p.slice(0, CHUNK));
            p = p.slice(CHUNK);
        }
        cur += p;
    }
    if (cur) chunks.push(cur);
    if (chunks.length === 0) chunks.push("");
    return {
        kind: "txt",
        title,
        chunks,
        sectionCount: chunks.length,
        sectionLabel: (i) => `Part ${i + 1}`,
        sectionText: async (i) => chunks[i],
        domText: async (i) => chunks[i],
    };
}
