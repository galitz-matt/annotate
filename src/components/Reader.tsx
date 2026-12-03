import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAnnotations } from "../hooks/useAnnotations";
import { useChat } from "../hooks/useChat";
import type { OpenedDoc } from "../lib/documents/load";
import { annotationsToMarkdown } from "../lib/export";
import { findInDocument, FindMatch, MIN_QUERY } from "../lib/find";
import { TextIndex } from "../lib/search";
import { Anchor, Annotation, Settings, UiPrefs } from "../lib/types";
import { DocumentView, NavTarget } from "./DocumentView";
import { FindBar } from "./FindBar";
import { PageIndicator } from "./PageIndicator";
import { AnnotationDetail, AnnotationList } from "./Sidebar";
import { Toast, ToastData } from "./Toast";

const MIN_SIDEBAR = 280;
const maxSidebar = () => Math.max(MIN_SIDEBAR, Math.min(720, window.innerWidth - 420));

export function Reader({
    opened,
    settings,
    onOpenSettings,
    onUpdateUi,
}: {
    opened: OpenedDoc;
    settings: Settings;
    onOpenSettings: () => void;
    onUpdateUi: (patch: Partial<UiPrefs>) => void;
}) {
    const { doc, docId, path } = opened;
    const store = useAnnotations(docId, path, doc.title);
    const { annotations, update, remove } = store;
    const index = useMemo(() => new TextIndex(doc), [doc]);
    const chat = useChat({ doc, index, settings, annotations, update });

    const isPdf = doc.kind === "pdf";
    const [sidebar, setSidebarState] = useState(settings.ui.sidebarOpen);
    const [sidebarWidth, setSidebarWidth] = useState(() => Math.min(maxSidebar(), Math.max(MIN_SIDEBAR, settings.ui.sidebarWidth)));
    const sidebarRef = useRef({ open: sidebar, width: sidebarWidth });
    sidebarRef.current = { open: sidebar, width: sidebarWidth };

    const setSidebar = useCallback(
        (open: boolean | ((o: boolean) => boolean)) => {
            const next = typeof open === "function" ? open(sidebarRef.current.open) : open;
            setSidebarState(next);
            onUpdateUi({ sidebarOpen: next });
        },
        [onUpdateUi]
    );

    // Estimate of the fitted zoom (window minus the sidebar), refined from the real pane width below.
    const [zoom, setZoom] = useState(() => {
        if (doc.kind !== "pdf") return 1;
        const widest = Math.max(...doc.pageSizes.slice(0, 20).map((p) => p.width));
        const side = settings.ui.sidebarOpen ? settings.ui.sidebarWidth : 40;
        return Math.min(3, Math.max(0.5, Math.round(((window.innerWidth - side - 32) / widest) * 100) / 100));
    });
    // PDFs open fitted to the pane width and stay fitted (also when the sidebar toggles or the window resizes)
    // until the user zooms by hand.
    const [fit, setFit] = useState(isPdf);
    const scrollRef = useRef<HTMLDivElement>(null);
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
    const currentSection = store.lastSection ?? 0;

    const goToSection = useCallback((section: number, start?: number, end?: number) => {
        setNav({ section, start, end, nonce: ++nonce.current });
    }, []);

    /* ----------------------------------------------------------------- toast */
    const [toast, setToast] = useState<ToastData | null>(null);
    const toastTimer = useRef<number | undefined>(undefined);
    const showToast = useCallback((t: ToastData, ms = 6000) => {
        window.clearTimeout(toastTimer.current);
        setToast(t);
        toastTimer.current = window.setTimeout(() => setToast(null), ms);
    }, []);
    useEffect(() => () => window.clearTimeout(toastTimer.current), []);

    /* ----------------------------------------------------------- annotations */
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
            if (a) goToSection(a.anchor.section, a.anchor.start, a.anchor.end);
        },
        [annotations, activeId, leave, setSidebar, goToSection]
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

    const deleteAnnotation = (a: Annotation) => {
        chat.stop(a.id);
        remove(a.id);
        setActiveId(null);
        showToast({ text: "Annotation deleted.", actionLabel: "Undo", onAction: () => store.restore(a) });
    };

    const exportMarkdown = async () => {
        if (annotations.length === 0) return;
        const md = annotationsToMarkdown(doc.title, annotations, doc.sectionLabel);
        try {
            await navigator.clipboard.writeText(md);
            showToast({ text: `Copied ${annotations.length} ${annotations.length === 1 ? "annotation" : "annotations"} as Markdown.` }, 3500);
        } catch {
            showToast({ text: "Couldn't access the clipboard." }, 3500);
        }
    };

    /* ------------------------------------------------------------------ find */
    const [findOpen, setFindOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [findFocus, setFindFocus] = useState(0);
    const [results, setResults] = useState<{ matches: FindMatch[]; truncated: boolean; searching: boolean }>({
        matches: [],
        truncated: false,
        searching: false,
    });
    const [cur, setCur] = useState(0);
    const sectionRef = useRef(currentSection);
    sectionRef.current = currentSection;
    const tooShort = query.trim().length < MIN_QUERY;

    useEffect(() => {
        if (!findOpen || tooShort) {
            setResults({ matches: [], truncated: false, searching: false });
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setResults((r) => ({ ...r, searching: true }));
            const res = await findInDocument(doc, query, () => cancelled);
            if (cancelled) return;
            setResults({ ...res, searching: false });
            // Start at the first match at or after where the reader is.
            const first = Math.max(0, res.matches.findIndex((m) => m.section >= sectionRef.current));
            setCur(first);
            const m = res.matches[first];
            if (m) goToSection(m.section, m.start, m.end);
        }, 250);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [findOpen, query, tooShort, doc, goToSection]);

    const stepMatch = useCallback(
        (dir: 1 | -1) => {
            const n = results.matches.length;
            if (n === 0) return;
            const i = (cur + dir + n) % n;
            setCur(i);
            const m = results.matches[i];
            goToSection(m.section, m.start, m.end);
        },
        [results.matches, cur, goToSection]
    );
    const openFind = useCallback(() => {
        setFindOpen(true);
        setFindFocus((n) => n + 1);
    }, []);
    const closeFind = useCallback(() => setFindOpen(false), []);

    /* ------------------------------------------------------------ zoom / fit */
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

    const zoomBy = useCallback(
        (dir: 1 | -1) => {
            setFit(false);
            setZoom((z) => Math.min(isPdf ? 3 : 2, Math.max(isPdf ? 0.5 : 0.7, Math.round((z + dir * (isPdf ? 0.25 : 0.1)) * 100) / 100)));
        },
        [isPdf]
    );
    const resetZoom = useCallback(() => {
        if (isPdf) setFit(true);
        else {
            setFit(false);
            setZoom(1);
        }
    }, [isPdf]);

    /* ------------------------------------------------------------- shortcuts */
    const [jumpFocus, setJumpFocus] = useState(0);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!e.metaKey || e.altKey || e.ctrlKey) return;
            const k = e.key.toLowerCase();
            if (k === "f") openFind();
            else if (k === "g") stepMatch(e.shiftKey ? -1 : 1);
            else if (k === "j") setJumpFocus((n) => n + 1);
            else if (k === "\\") setSidebar((o) => !o);
            else if (k === "=" || k === "+") zoomBy(1);
            else if (k === "-") zoomBy(-1);
            else if (k === "0") resetZoom();
            else return;
            e.preventDefault();
        };
        const onEsc = (e: KeyboardEvent) => {
            if (e.key === "Escape" && findOpen && !(e.target as HTMLElement)?.closest?.(".find-bar")) closeFind();
        };
        window.addEventListener("keydown", onKey);
        window.addEventListener("keydown", onEsc);
        return () => {
            window.removeEventListener("keydown", onKey);
            window.removeEventListener("keydown", onEsc);
        };
    }, [openFind, stepMatch, setSidebar, zoomBy, resetZoom, findOpen, closeFind]);

    /* ------------------------------------------------------ sidebar resizing */
    const startResize = (e: React.PointerEvent) => {
        e.preventDefault();
        const handle = e.currentTarget as HTMLElement;
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
            const w = Math.min(maxSidebar(), Math.max(MIN_SIDEBAR, window.innerWidth - ev.clientX));
            setSidebarWidth(w);
        };
        const up = (ev: PointerEvent) => {
            handle.releasePointerCapture(ev.pointerId);
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", up);
            onUpdateUi({ sidebarWidth: sidebarRef.current.width });
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
    };

    const findState = findOpen ? { matches: results.matches, current: cur } : null;

    return (
        <div className="reader">
            <div className="reader-bar">
                <span className="doc-title" title={path}>
                    {doc.title}
                </span>
                <PageIndicator kind={doc.kind} section={currentSection} total={doc.sectionCount} onJump={(s) => goToSection(s)} focusToken={jumpFocus} />
                <div className="bar-actions">
                    <button onClick={openFind} className={findOpen ? "on" : ""} title="Find in document (⌘F)">
                        Find
                    </button>
                    <button onClick={() => zoomBy(-1)} title="Zoom out (⌘−)">
                        −
                    </button>
                    <span className="zoom-label">{Math.round(zoom * 100)}%</span>
                    <button onClick={() => zoomBy(1)} title="Zoom in (⌘+)">
                        +
                    </button>
                    {isPdf ? (
                        <button onClick={() => setFit(true)} className={fit ? "on" : ""} title="Fit page width (⌘0)">
                            Fit width
                        </button>
                    ) : (
                        <button onClick={resetZoom} title="Reset text size (⌘0)">
                            Reset
                        </button>
                    )}
                    <button onClick={() => setSidebar((s) => !s)} className={sidebar ? "on" : ""} title="Show or hide annotations (⌘\)">
                        Annotations{annotations.length ? ` (${annotations.length})` : ""}
                    </button>
                </div>
            </div>
            {findOpen && (
                <FindBar
                    query={query}
                    onQuery={setQuery}
                    count={results.matches.length}
                    current={cur}
                    searching={results.searching}
                    truncated={results.truncated}
                    tooShort={tooShort}
                    onNext={() => stepMatch(1)}
                    onPrev={() => stepMatch(-1)}
                    onClose={closeFind}
                    focusToken={findFocus}
                />
            )}
            <div className="reader-body">
                {!store.loaded ? (
                    <div className="doc-scroll doc-loading">Loading…</div>
                ) : (
                    <DocumentView
                        doc={doc}
                        annotations={annotations}
                        activeId={activeId}
                        zoom={zoom}
                        find={findState}
                        scrollRef={scrollRef}
                        nav={nav ?? restoreRef.current ?? null}
                        onCreate={create}
                        onOpenAnnotation={open}
                        onProgress={store.setProgress}
                    />
                )}
                {sidebar ? (
                    <>
                        <div className="resizer" onPointerDown={startResize} role="separator" aria-orientation="vertical" title="Drag to resize" />
                        <aside className="sidebar" style={{ width: sidebarWidth }}>
                            <div className="sidebar-head">
                                <span>Annotations</span>
                                <button className="icon" onClick={() => setSidebar(false)} title="Collapse panel (⌘\)" aria-label="Collapse annotations panel">
                                    ⟩
                                </button>
                            </div>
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
                                    onDelete={() => deleteAnnotation(active)}
                                    onNote={(text) => update(active.id, { note: text })}
                                    onSend={(text) => chat.send(active.id, text)}
                                    onStop={() => chat.stop(active.id)}
                                />
                            ) : (
                                <AnnotationList doc={doc} annotations={annotations} activeId={activeId} onOpen={open} onExport={exportMarkdown} />
                            )}
                        </aside>
                    </>
                ) : (
                    <button className="rail" onClick={() => setSidebar(true)} title="Show annotations (⌘\)" aria-label="Show annotations panel">
                        <span>⟨</span>
                        {annotations.length > 0 && <span className="badge-count">{annotations.length}</span>}
                    </button>
                )}
            </div>
            <Toast toast={toast} onDismiss={() => setToast(null)} />
        </div>
    );
}
