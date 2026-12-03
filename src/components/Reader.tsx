import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnnotations } from "../hooks/useAnnotations";
import { useChat } from "../hooks/useChat";
import type { OpenedDoc } from "../lib/documents/load";
import { TextIndex } from "../lib/search";
import { Anchor, Settings } from "../lib/types";
import { DocumentView, NavTarget } from "./DocumentView";
import { AnnotationDetail, AnnotationList } from "./Sidebar";

export function Reader({ opened, settings }: { opened: OpenedDoc; settings: Settings }) {
    const { doc, docId, path } = opened;
    const store = useAnnotations(docId, path, doc.title);
    const { annotations, update, remove } = store;
    const index = useMemo(() => new TextIndex(doc), [doc]);
    const chat = useChat({ doc, index, settings, annotations, update });

    const isPdf = doc.kind === "pdf";
    const [zoom, setZoom] = useState(isPdf ? 1.25 : 1);
    const [sidebar, setSidebar] = useState(true);
    const [activeId, setActiveId] = useState<string | null>(null);
    const [nav, setNav] = useState<NavTarget | null>(null);
    const nonce = useRef(0);
    const active = annotations.find((a) => a.id === activeId) ?? null;

    // Resume where the reader left off.
    const restored = useRef(false);
    useEffect(() => {
        if (store.loaded && !restored.current) {
            restored.current = true;
            if (store.lastSection) setNav({ section: store.lastSection, nonce: ++nonce.current });
        }
    }, [store.loaded, store.lastSection]);

    /** Empty drafts (a note nobody wrote, a chat nobody started) are discarded when left. */
    const leave = useCallback(() => {
        const a = annotations.find((x) => x.id === activeId);
        if (a && ((a.kind === "note" && !a.note.trim()) || (a.kind === "ai" && a.messages.length === 0 && chat.streaming[a.id] === undefined))) {
            remove(a.id);
        }
    }, [annotations, activeId, remove, chat.streaming]);

    const open = useCallback(
        (id: string) => {
            if (id !== activeId) leave();
            const a = annotations.find((x) => x.id === id);
            setActiveId(id);
            setSidebar(true);
            if (a) setNav({ section: a.anchor.section, start: a.anchor.start, end: a.anchor.end, nonce: ++nonce.current });
        },
        [annotations, activeId, leave]
    );

    const create = (kind: "note" | "ai", anchor: Anchor) => {
        leave();
        const a = store.create(kind, anchor);
        setActiveId(a.id);
        setSidebar(true);
    };

    const back = () => {
        leave();
        setActiveId(null);
    };

    const clampZoom = (z: number) => Math.min(isPdf ? 3 : 2, Math.max(isPdf ? 0.5 : 0.7, Math.round(z * 100) / 100));
    const step = isPdf ? 0.25 : 0.1;

    return (
        <div className="reader">
            <div className="reader-bar">
                <span className="doc-title" title={path}>
                    {doc.title}
                </span>
                <div className="bar-actions">
                    <button onClick={() => setZoom((z) => clampZoom(z - step))} title="Zoom out">
                        −
                    </button>
                    <span className="zoom-label">{Math.round(zoom * 100)}%</span>
                    <button onClick={() => setZoom((z) => clampZoom(z + step))} title="Zoom in">
                        +
                    </button>
                    <button onClick={() => setSidebar((s) => !s)} className={sidebar ? "on" : ""}>
                        Annotations{annotations.length ? ` (${annotations.length})` : ""}
                    </button>
                </div>
            </div>
            <div className="reader-body">
                <DocumentView
                    doc={doc}
                    annotations={annotations}
                    activeId={activeId}
                    zoom={zoom}
                    nav={nav}
                    onCreate={create}
                    onOpenAnnotation={open}
                    onProgress={store.setProgress}
                />
                {sidebar && (
                    <aside className="sidebar">
                        {active ? (
                            <AnnotationDetail
                                doc={doc}
                                annotation={active}
                                streaming={chat.streaming[active.id]}
                                error={chat.errors[active.id]}
                                onBack={back}
                                onGoTo={() => open(active.id)}
                                onDelete={() => {
                                    chat.stop(active.id);
                                    remove(active.id);
                                    setActiveId(null);
                                }}
                                onNote={(text) => update(active.id, { note: text })}
                                onSend={(text) => chat.send(active.id, text)}
                                onStop={() => chat.stop(active.id)}
                            />
                        ) : (
                            <AnnotationList doc={doc} annotations={annotations} activeId={activeId} onOpen={open} />
                        )}
                    </aside>
                )}
            </div>
        </div>
    );
}
