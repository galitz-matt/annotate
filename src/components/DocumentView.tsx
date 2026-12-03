import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { anchorFromRange, offsetAtPoint, rangeFromOffsets, resolveOffsets, sectionText } from "../lib/anchor";
import type { LoadedDoc } from "../lib/documents/types";
import { clearHighlights, paintHighlights } from "../lib/highlights";
import { Anchor, Annotation } from "../lib/types";
import { SelectionMenu } from "./SelectionMenu";
import { EpubSection, PageSize, PdfSection, TxtSection } from "./sections";

const FALLBACK_SIZE: PageSize = { width: 612, height: 792 };

export type NavTarget = { section: number; start?: number; end?: number; nonce: number };

type Props = {
    doc: LoadedDoc;
    annotations: Annotation[];
    activeId: string | null;
    zoom: number;
    nav: NavTarget | null;
    onCreate: (kind: "note" | "ai", anchor: Anchor) => void;
    onOpenAnnotation: (id: string) => void;
    onProgress: (section: number) => void;
};

export function DocumentView({ doc, annotations, activeId, zoom, nav, onCreate, onOpenAnnotation, onProgress }: Props) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const roots = useRef(new Map<number, HTMLElement>());
    const [rev, setRev] = useState(0);
    const [menu, setMenu] = useState<{ x: number; y: number; anchor: Anchor } | null>(null);
    const [sizes, setSizes] = useState<PageSize[]>([]);

    // Measure every page up front (in small batches) so the scroll height is right from the start
    // and pages never jump when they load.
    useEffect(() => {
        if (doc.kind !== "pdf") return;
        let live = true;
        setSizes([]);
        (async () => {
            const out: PageSize[] = [];
            for (let i = 0; i < doc.sectionCount && live; i++) {
                const v = (await doc.pdf.getPage(i + 1)).getViewport({ scale: 1 });
                out.push({ width: v.width, height: v.height });
                if (i === 0 || out.length % 25 === 0 || i === doc.sectionCount - 1) setSizes(out.slice());
            }
        })().catch((e) => console.error("Measuring pages failed:", e));
        return () => {
            live = false;
        };
    }, [doc]);

    // Pages register/unregister as they render. Coalesce into at most one repaint per frame, and
    // only when the registry actually changed.
    const frame = useRef(0);
    const register = useCallback((section: number, el: HTMLElement | null) => {
        if (el ? roots.current.get(section) === el : !roots.current.has(section)) return;
        if (el) roots.current.set(section, el);
        else roots.current.delete(section);
        if (!frame.current) {
            frame.current = requestAnimationFrame(() => {
                frame.current = 0;
                setRev((r) => r + 1);
            });
        }
    }, []);
    useEffect(() => () => cancelAnimationFrame(frame.current), []);

    /* ------------------------------------------------------------ highlights */
    useLayoutEffect(() => {
        const set = { note: [] as Range[], ai: [] as Range[], active: [] as Range[] };
        const textCache = new Map<number, string>();
        for (const a of annotations) {
            const root = roots.current.get(a.anchor.section);
            if (!root) continue;
            let text = textCache.get(a.anchor.section);
            if (text === undefined) textCache.set(a.anchor.section, (text = sectionText(root)));
            const off = resolveOffsets(text, a.anchor);
            if (!off) continue;
            const range = rangeFromOffsets(root, off.start, off.end);
            if (!range) continue;
            (a.id === activeId ? set.active : a.kind === "note" ? set.note : set.ai).push(range);
        }
        paintHighlights(set);
    }, [annotations, activeId, rev]);
    useEffect(() => clearHighlights, []);

    /* ------------------------------------------------------------- selection */
    const onMouseUp = (e: React.MouseEvent) => {
        const { clientX, clientY } = e;
        // Let the browser finalise the selection first.
        setTimeout(() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
                setMenu(null);
                return;
            }
            const range = sel.getRangeAt(0);
            const startEl = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest(
                "[data-section]"
            ) as HTMLElement | null;
            if (!startEl || !scrollRef.current?.contains(startEl)) {
                setMenu(null);
                return;
            }
            const section = Number(startEl.dataset.section);
            const anchor = anchorFromRange(range, startEl, section);
            setMenu(anchor ? { x: clientX, y: clientY, anchor } : null);
        }, 0);
    };

    const onClick = (e: React.MouseEvent) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        const rootEl = (e.target as Element).closest("[data-section]") as HTMLElement | null;
        if (!rootEl) return;
        const section = Number(rootEl.dataset.section);
        const off = offsetAtPoint(rootEl, e.clientX, e.clientY);
        if (off === null) return;
        const text = sectionText(rootEl);
        const hit = annotations
            .filter((a) => a.anchor.section === section)
            .map((a) => ({ a, r: resolveOffsets(text, a.anchor) }))
            .filter((x) => x.r && off >= x.r.start && off <= x.r.end)
            .sort((p, q) => p.r!.end - p.r!.start - (q.r!.end - q.r!.start))[0];
        if (hit) onOpenAnnotation(hit.a.id);
    };

    const choose = (kind: "note" | "ai") => {
        if (!menu) return;
        onCreate(kind, menu.anchor);
        setMenu(null);
        window.getSelection()?.removeAllRanges();
    };

    useEffect(() => {
        const close = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
        window.addEventListener("keydown", close);
        return () => window.removeEventListener("keydown", close);
    }, []);

    /* ------------------------------------------------------------ navigation */
    const pendingNav = useRef<NavTarget | null>(null);
    useEffect(() => {
        if (!nav) return;
        pendingNav.current = nav;
        scrollRef.current
            ?.querySelector(`[data-section-wrap="${nav.section}"]`)
            ?.scrollIntoView({ block: "start" });
    }, [nav]);
    // Runs after each registration, so a page that was still rendering gets handled once it is ready.
    useEffect(() => {
        const n = pendingNav.current;
        if (!n) return;
        if (n.start === undefined) {
            pendingNav.current = null;
            return;
        }
        const root = roots.current.get(n.section);
        if (!root) return;
        const range = rangeFromOffsets(root, n.start, n.end ?? n.start);
        const rect = range?.getBoundingClientRect();
        const box = scrollRef.current?.getBoundingClientRect();
        if (rect && box && (rect.height > 0 || rect.width > 0)) {
            scrollRef.current!.scrollBy({ top: rect.top - box.top - box.height / 3 });
            pendingNav.current = null;
        }
    }, [rev, nav]);

    /* ---------------------------------------------------------- read position */
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        let t: number | undefined;
        const handler = () => {
            setMenu(null);
            window.clearTimeout(t);
            t = window.setTimeout(() => {
                const top = el.getBoundingClientRect().top;
                const wraps = el.querySelectorAll<HTMLElement>("[data-section-wrap]");
                for (const w of wraps) {
                    if (w.getBoundingClientRect().bottom > top + 40) {
                        onProgress(Number(w.dataset.sectionWrap));
                        break;
                    }
                }
            }, 400);
        };
        el.addEventListener("scroll", handler, { passive: true });
        return () => {
            el.removeEventListener("scroll", handler);
            window.clearTimeout(t);
        };
    }, [onProgress]);

    const sections = Array.from({ length: doc.sectionCount }, (_, i) => {
        switch (doc.kind) {
            case "pdf":
                return (
                    <PdfSection
                        key={i}
                        index={i}
                        pdf={doc.pdf}
                        scale={zoom}
                        size={sizes[i] ?? sizes[sizes.length - 1] ?? FALLBACK_SIZE}
                        scrollRef={scrollRef}
                        register={register}
                    />
                );
            case "epub":
                return <EpubSection key={i} index={i} html={doc.chapters[i].html} register={register} />;
            case "txt":
                return <TxtSection key={i} index={i} text={doc.chunks[i]} register={register} />;
        }
    });

    return (
        <div
            ref={scrollRef}
            className={`doc-scroll doc-${doc.kind}`}
            style={{ ["--zoom" as string]: zoom }}
            onMouseUp={onMouseUp}
            onClick={onClick}
        >
            <div className="doc-column">{sections}</div>
            {menu && <SelectionMenu x={menu.x} y={menu.y} onAnnotate={() => choose("note")} onAsk={() => choose("ai")} />}
        </div>
    );
}
