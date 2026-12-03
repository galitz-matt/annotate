import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { describeAiError } from "../lib/aiErrors";
import type { LoadedDoc } from "../lib/documents/types";
import { Annotation, Provider } from "../lib/types";
import { Inline } from "./Inline";

/* ------------------------------------------------------------------- list */

type ListProps = {
    doc: LoadedDoc;
    annotations: Annotation[];
    activeId: string | null;
    onOpen: (id: string) => void;
    onExport: () => void;
};

/** Does an annotation match what the user typed? Looks at the passage, the note and the AI conversation. */
export function matchesQuery(a: Annotation, label: string, q: string): boolean {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    const hay = [a.anchor.quote, label, a.note, ...a.messages.map((m) => m.text)].join("\n").toLowerCase();
    return hay.includes(needle);
}

export function AnnotationList({ doc, annotations, activeId, onOpen, onExport }: ListProps) {
    const [filter, setFilter] = useState<"all" | "note" | "ai">("all");
    const [query, setQuery] = useState("");
    const items = annotations
        .filter((a) => filter === "all" || a.kind === filter)
        .filter((a) => matchesQuery(a, doc.sectionLabel(a.anchor.section), query))
        .sort((a, b) => a.anchor.section - b.anchor.section || a.anchor.start - b.anchor.start);

    return (
        <div className="panel">
            <div className="tabs">
                {(["all", "note", "ai"] as const).map((f) => (
                    <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
                        {f === "all" ? "All" : f === "note" ? "Notes" : "AI chats"}
                    </button>
                ))}
            </div>
            {annotations.length > 0 && (
                <div className="list-tools">
                    <input type="search" placeholder="Search annotations" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
                    <button onClick={onExport} title="Copy all annotations as Markdown">
                        Copy as Markdown
                    </button>
                </div>
            )}
            <div className="list">
                {items.length === 0 && (
                    <p className="empty">
                        {annotations.length === 0
                            ? "Select text in the document, then choose Annotate or Ask AI."
                            : query.trim()
                              ? `Nothing matches “${query.trim()}”.`
                              : "Nothing in this filter."}
                    </p>
                )}
                {items.map((a) => {
                    const last = a.messages[a.messages.length - 1];
                    const preview = (a.kind === "note" ? a.note : last?.text ?? "").replace(/[*_`#>]+/g, "").trim();
                    return (
                        <button key={a.id} className={`item ${a.id === activeId ? "active" : ""}`} onClick={() => onOpen(a.id)}>
                            <div className="item-head">
                                <span className={`badge ${a.kind}`}>{a.kind === "note" ? "✎ Note" : "✦ AI"}</span>
                                <span className="where">{doc.sectionLabel(a.anchor.section)}</span>
                            </div>
                            <div className="quote">“{a.anchor.quote.slice(0, 140)}”</div>
                            {preview && <div className="preview">{preview.slice(0, 140)}</div>}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

/* ----------------------------------------------------------------- detail */

type DetailProps = {
    doc: LoadedDoc;
    annotation: Annotation;
    streaming: string | undefined;
    error: unknown;
    provider: Provider;
    onOpenSettings: () => void;
    onBack: () => void;
    onGoTo: () => void;
    onDelete: () => void;
    onNote: (text: string) => void;
    onSend: (text: string) => void;
    onStop: () => void;
};

export function AnnotationDetail(p: DetailProps) {
    const a = p.annotation;
    return (
        <div className="panel">
            <div className="detail-head">
                <button className="link" onClick={p.onBack}>
                    ← All annotations
                </button>
                <button className="link danger" onClick={p.onDelete}>
                    Delete
                </button>
            </div>
            <button className="passage" onClick={p.onGoTo} title="Go to passage">
                <span className="where">{p.doc.sectionLabel(a.anchor.section)}</span>
                <span className="quote">“{a.anchor.quote}”</span>
            </button>
            {a.kind === "note" ? <NoteEditor key={a.id} value={a.note} onChange={p.onNote} /> : <Chat key={a.id} {...p} />}
        </div>
    );
}

function NoteEditor({ value, onChange }: { value: string; onChange: (t: string) => void }) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => ref.current?.focus(), []);
    return (
        <textarea
            ref={ref}
            className="note-input"
            placeholder="Write your note…"
            value={value}
            onChange={(e) => onChange(e.target.value)}
        />
    );
}

function Chat({ annotation: a, streaming, error, provider, onOpenSettings, onSend, onStop }: DetailProps) {
    const [draft, setDraft] = useState("");
    const input = useRef<HTMLTextAreaElement>(null);
    const bottom = useRef<HTMLDivElement>(null);
    const busy = streaming !== undefined;

    useEffect(() => input.current?.focus(), []);
    useEffect(() => bottom.current?.scrollIntoView({ block: "end" }), [a.messages.length, streaming]);

    const submit = () => {
        const t = draft.trim();
        if (!t || busy) return;
        setDraft("");
        onSend(t);
    };

    const lastIsUser = a.messages[a.messages.length - 1]?.role === "user";

    return (
        <div className="chat">
            <div className="messages">
                {a.messages.length === 0 && !busy && <p className="empty">Ask anything about this passage.</p>}
                {a.messages.map((m, i) => (
                    <div key={i} className={`msg ${m.role}`}>
                        {m.role === "assistant" ? <Markdown>{m.text}</Markdown> : m.text}
                    </div>
                ))}
                {busy && (
                    <div className="msg assistant">{streaming ? <Markdown>{streaming}</Markdown> : <span className="dots">Thinking…</span>}</div>
                )}
                {error !== undefined && (() => {
                    const f = describeAiError(error, provider);
                    return (
                        <div className="msg error" role="alert">
                            <strong>{f.title}</strong>
                            <span>
                                <Inline text={f.body} />
                            </span>
                            {f.detail && (
                                <details>
                                    <summary>Details</summary>
                                    <code>{f.detail}</code>
                                </details>
                            )}
                            <span className="error-actions">
                                {f.settingsHelps && (
                                    <button className="link" onClick={onOpenSettings}>
                                        Open settings
                                    </button>
                                )}
                                {f.retryable && lastIsUser && !busy && (
                                    <button className="link" onClick={() => onSend(a.messages[a.messages.length - 1].text)}>
                                        Try again
                                    </button>
                                )}
                            </span>
                        </div>
                    );
                })()}
                <div ref={bottom} />
            </div>
            <div className="composer">
                <textarea
                    ref={input}
                    rows={2}
                    placeholder="Ask about this passage…  (Enter to send)"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            submit();
                        }
                    }}
                />
                {busy ? <button onClick={onStop}>Stop</button> : <button onClick={submit} disabled={!draft.trim()}>Send</button>}
            </div>
        </div>
    );
}
