import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnnotations } from "../hooks/useAnnotations";
import { useChat } from "../hooks/useChat";
import type { OpenedDoc } from "../lib/documents/load";
import { TextIndex } from "../lib/search";
import { Anchor, Settings } from "../lib/types";
import { DocumentView, NavTarget } from "./DocumentView";
import { AnnotationDetail, AnnotationList } from "./Sidebar";

export function Reader({ opened, settings, onOpenSettings }: { opened: OpenedDoc; settings: Settings; onOpenSettings: () => void }) {
    const { doc, docId, path } = opened;
    const store = useAnnotations(docId, path, doc.title);
    const { annotations, update, remove } = store;
    const index = useMemo(() => new TextIndex(doc), [doc]);
    const chat = useChat({ doc, index, settings, annotations, update });

    const isPdf = doc.kind === "pdf";
    // Estimate of the fitted zoom (window minus the 360px sidebar), refined from the real pane width below.
    const [zoom, setZoom] = useState(() => {
        if (doc.kind !== "pdf") return 1;
        const widest = Math.max(...doc.pageSizes.slice(0, 20).map((p) => p.width));
        return Math.min(3, Math.max(0.5, Math.round(((window.innerWidth - 360 - 32) / widest) * 100) / 100));
    });
    // PDFs open fitted to the pane width and stay fitted (also when the sidebar toggles or the window resizes)
    // until the user zooms by hand.
    const [fit, setFit] = useState(isPdf);
    const scrollRef = useRef<HTMLDivElement>(null);
    const [sidebar, setSidebar] = useState(true);
    const [activeId, setActiveId] = useState<string | null>(null);
    const [nav, setNav] = useState<NavTarget | null>(null);
    const nonce = useRef(0);
    // The saved position is applied as the viewer first mounts, so it opens already scrolled there.
    // Frozen when loading finishes: later scrolling updates lastSection and must not re-trigger it.
    const restoreRef = useRef<NavTarget | null | undefined>(undefined);
    if (store.loaded && restoreRef.current === undefined) {
        restoreRef.current = store.lastSection ? { section: store.lastSection, nonce: 0 } : null;
    }
    const active = annotations.find((a) => a.id === activeId) ?? null;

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

    useEffect(() => {
        const el = scrollRef.current;
        if (!fit || doc.kind !== "pdf" || !el) return;
        const apply = () => {
            // Fit the widest of the first pages (spreads are usually uniform); 32px = column padding.
            const widest = Math.max(...doc.pageSizes.slice(0, 20).map((p) => p.width));
            const z = Math.round(((el.clientWidth - 32) / widest) * 100) / 100;
            if (z > 0.2) setZoom(Math.min(3, Math.max(0.5, z)));
        };
        apply();
        let t: number | undefined;
        const ro = new ResizeObserver(() => {
            window.clearTimeout(t);
            t = window.setTimeout(apply, 150); // don't re-render every page on each resize frame
        });
        ro.observe(el);
        return () => {
            ro.disconnect();
            window.clearTimeout(t);
        };
    }, [fit, doc, store.loaded]);

    const clampZoom = (z: number) => Math.min(isPdf ? 3 : 2, Math.max(isPdf ? 0.5 : 0.7, Math.round(z * 100) / 100));
    const step = isPdf ? 0.25 : 0.1;

    return (
        <div className="reader">
            <div className="reader-bar">
                <span className="doc-title" title={path}>
                    {doc.title}
                </span>
                <div className="bar-actions">
                    <button onClick={() => { setFit(false); setZoom((z) => clampZoom(z - step)); }} title="Zoom out">
                        −
                    </button>
                    <span className="zoom-label">{Math.round(zoom * 100)}%</span>
                    <button onClick={() => { setFit(false); setZoom((z) => clampZoom(z + step)); }} title="Zoom in">
                        +
                    </button>
                    {isPdf && (
                        <button onClick={() => setFit(true)} className={fit ? "on" : ""} title="Fit page width">
                            Fit width
                        </button>
                    )}
                    <button onClick={() => setSidebar((s) => !s)} className={sidebar ? "on" : ""}>
                        Annotations{annotations.length ? ` (${annotations.length})` : ""}
                    </button>
                </div>
            </div>
            <div className="reader-body">
                {!store.loaded ? (
                    <div className="doc-scroll doc-loading">Loading…</div>
                ) : (
                <DocumentView
                    doc={doc}
                    annotations={annotations}
                    activeId={activeId}
                    zoom={zoom}
                    scrollRef={scrollRef}
                    nav={nav ?? restoreRef.current ?? null}
                    onCreate={create}
                    onOpenAnnotation={open}
                    onProgress={store.setProgress}
                />
                )}
                {sidebar && (
                    <aside className="sidebar">
                        {active ? (
                            <AnnotationDetail
                                doc={doc}
                                annotation={active}
                                streaming={chat.streaming[active.id]}
                                error={chat.errors[active.id]}
                                provider={settings.provider}
                                onOpenSettings={onOpenSettings}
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
