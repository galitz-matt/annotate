import type { LoadedDoc } from "./documents/types";

const STOP = new Set(
    "the a an and or of to in on for with is are was were be been it this that these those what why how who when where which does do did can could would should about from as at by not but if then than so such into their there they them his her its you your i we our me my".split(" ")
);

export type Hit = { section: number; text: string; score: number };

const WINDOW = 700;
const STRIDE = 500;

/** Lazy full-text index over the document's sections, used to pull relevant passages into AI prompts. */
export class TextIndex {
    private texts: (string | undefined)[];
    private building: Promise<void> | null = null;

    constructor(private doc: LoadedDoc) {
        this.texts = new Array(doc.sectionCount);
    }

    async sectionText(i: number): Promise<string> {
        return (this.texts[i] ??= await this.doc.sectionText(i));
    }

    ensureAll(): Promise<void> {
        this.building ??= (async () => {
            for (let i = 0; i < this.doc.sectionCount; i++) await this.sectionText(i);
        })();
        return this.building;
    }

    async search(query: string, limit: number, exclude?: { section: number; start: number; end: number }): Promise<Hit[]> {
        const terms = Array.from(
            new Set(query.toLowerCase().match(/[\p{L}\p{N}']{3,}/gu)?.filter((t) => !STOP.has(t)) ?? [])
        );
        if (terms.length === 0) return [];
        await this.ensureAll();

        const windows: { section: number; text: string; lower: string }[] = [];
        for (let s = 0; s < this.doc.sectionCount; s++) {
            const t = this.texts[s]!;
            for (let i = 0; i < Math.max(1, t.length); i += STRIDE) {
                const text = t.slice(i, i + WINDOW);
                if (text.trim()) windows.push({ section: s, text, lower: text.toLowerCase() });
            }
        }
        const df = terms.map((t) => windows.reduce((n, w) => n + (w.lower.includes(t) ? 1 : 0), 0));
        const scored: Hit[] = windows.map((w) => ({
            section: w.section,
            text: w.text.replace(/\s+/g, " ").trim(),
            score: terms.reduce((sum, t, k) => sum + (w.lower.includes(t) ? Math.log(1 + windows.length / (1 + df[k])) : 0), 0),
        }));

        const out: Hit[] = [];
        for (const h of scored.filter((h) => h.score > 0).sort((a, b) => b.score - a.score)) {
            if (exclude && h.section === exclude.section) {
                const t = this.texts[h.section]!;
                const idx = t.replace(/\s+/g, " ").indexOf(h.text.slice(0, 60));
                if (idx < 0 || (idx < exclude.end + WINDOW && idx + WINDOW > exclude.start)) continue;
            }
            if (out.some((o) => o.section === h.section && o.text.slice(0, 80) === h.text.slice(0, 80))) continue;
            out.push(h);
            if (out.length >= limit) break;
        }
        return out;
    }
}
