import { Annotation } from "./types";

const quote = (text: string) =>
    text
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");

/** All of a document's notes and AI conversations as Markdown, in reading order. */
export function annotationsToMarkdown(
    title: string,
    annotations: Annotation[],
    sectionLabel: (section: number) => string,
    date: Date = new Date()
): string {
    const sorted = [...annotations].sort((a, b) => a.anchor.section - b.anchor.section || a.anchor.start - b.anchor.start);
    const lines = [`# Annotations: ${title}`, "", `_${sorted.length} ${sorted.length === 1 ? "annotation" : "annotations"}, exported ${date.toISOString().slice(0, 10)}_`];
    for (const a of sorted) {
        lines.push("", `## ${sectionLabel(a.anchor.section)}`, "", quote(a.anchor.quote));
        if (a.kind === "note") {
            lines.push("", a.note.trim() ? `**Note:** ${a.note.trim()}` : "_(empty note)_");
        } else if (a.messages.length) {
            lines.push("", "**AI conversation**", "");
            for (const m of a.messages) lines.push(`- **${m.role === "user" ? "You" : "AI"}:** ${m.text.trim().replace(/\n+/g, "\n  ")}`);
        }
    }
    return lines.join("\n") + "\n";
}
