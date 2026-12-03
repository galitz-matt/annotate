import { aiChat } from "./backend";
import type { LoadedDoc } from "./documents/types";
import { TextIndex } from "./search";
import { Annotation, ChatMessage, Settings } from "./types";

const SYSTEM = `You are a reading companion inside a document annotation app. The user highlights a passage in a document and asks you about it.

You are given: the highlighted passage with its surrounding text, the user's other annotations and earlier AI conversations about the same document, and passages found elsewhere in the document that may be relevant. Use them when they help, and when you do, say where they come from (e.g. "on page 12" or "in your note on ..."). Ground answers in the document; if the document doesn't settle something, say so, and separate what the text says from your own knowledge.

Be concise and direct. Markdown is fine. You have no tools and cannot browse; answer from the text you were given.`;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).trimEnd() + "…" : s);

function summarize(a: Annotation, doc: LoadedDoc): string {
    const where = doc.sectionLabel(a.anchor.section);
    const head = `- ${where}, passage: "${clip(a.anchor.quote, 240)}"`;
    if (a.kind === "note") return `${head}\n  User's note: ${clip(a.note || "(empty)", 500)}`;
    const msgs = a.messages
        .map((m) => `${m.role === "user" ? "User" : "AI"}: ${clip(m.text, m.role === "user" ? 300 : 500)}`)
        .join("\n    ");
    return `${head}\n  Earlier conversation:\n    ${msgs || "(none yet)"}`;
}

export type AskArgs = {
    doc: LoadedDoc;
    index: TextIndex;
    settings: Settings;
    annotation: Annotation;
    all: Annotation[];
    /** History including the new user message as the last entry. */
    messages: ChatMessage[];
};

export async function buildPrompt({ doc, index, annotation, all, messages }: AskArgs): Promise<string> {
    const a = annotation.anchor;
    const secText = await index.sectionText(a.section);
    const around = `${secText.slice(Math.max(0, a.start - 1200), a.start)}⟦${a.exact}⟧${secText.slice(a.end, a.end + 1200)}`;

    const question = messages[messages.length - 1].text;
    const others = all.filter((x) => x.id !== annotation.id);
    const hits = await index.search(`${question} ${a.quote}`, 4, a);

    const parts: string[] = [`Document: "${doc.title}" (${doc.kind.toUpperCase()}, ${doc.sectionCount} ${doc.kind === "pdf" ? "pages" : "sections"})`];
    parts.push(
        `## Highlighted passage (${doc.sectionLabel(a.section)})\n"${a.quote}"\n\n### Surrounding text (passage marked with ⟦ ⟧)\n${clip(around, 3200)}`
    );
    if (others.length) {
        parts.push(`## The user's other annotations on this document\n${others.slice(0, 30).map((o) => summarize(o, doc)).join("\n")}`);
    }
    if (hits.length) {
        parts.push(
            `## Possibly relevant passages elsewhere in the document\n${hits
                .map((h) => `- ${doc.sectionLabel(h.section)}: "${h.text}"`)
                .join("\n")}`
        );
    }
    const history = messages.slice(0, -1);
    if (history.length) {
        parts.push(`## Conversation so far\n${history.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`).join("\n\n")}`);
    }
    parts.push(`## User's question\n${question}`);
    return parts.join("\n\n");
}

export async function askAI(args: AskArgs, onText: (chunk: string) => void, signal?: AbortSignal): Promise<void> {
    const prompt = await buildPrompt(args);
    const { settings } = args;
    const codex = settings.provider === "codex";
    await aiChat(
        {
            provider: settings.provider,
            system: SYSTEM,
            prompt,
            model: codex ? settings.codexModel : settings.model,
            path: codex ? settings.codexPath : settings.claudePath,
        },
        onText,
        signal
    );
}
