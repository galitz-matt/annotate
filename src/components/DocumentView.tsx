import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { anchorFromRange, offsetAtPoint, rangeFromOffsets, resolveOffsets, sectionText } from "../lib/anchor";
import type { LoadedDoc } from "../lib/documents/types";
import { clearHighlights, paintHighlights } from "../lib/highlights";
import type { FindMatch } from "../lib/find";
import { Anchor, Annotation } from "../lib/types";
import { SelectionMenu } from "./SelectionMenu";
import { EpubSection, PdfSection, TxtSection } from "./sections";

export type NavTarget = { section: number; start?: number; end?: number; nonce: number };

type Props = {
    doc: LoadedDoc;
    annotations: Annotation[];
    activeId: string | null;
    zoom: number;
    /** Search results to paint, with the focused one distinguished. */
    find?: { matches: FindMatch[]; current: number } | null;
    scrollRef: React.RefObject<HTMLDivElement | null>;
    nav: NavTarget | null;
    onCreate: (kind: "note" | "ai", anchor: Anchor) => void;
    onOpenAnnotation: (id: string) => void;
    onProgress: (section: number) => void;
};

export function DocumentView({ doc, annotations, activeId, zoom, find = null, scrollRef, nav, onCreate, onOpenAnnotation, onProgress }: Props) {
    const roots = useRef(new Map<number, HTMLElement>());
    const [rev, setRev] = useState(0);
    const [menu, setMenu] = useState<{ x: number; y: number; anchor: Anchor } | null>(null);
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

    // Keep the reader on the same content when the zoom changes. Page heights scale with the zoom but the
    // gaps between pages don't, so scaling the pixel offset drifts further the deeper into the book you are.
    // Instead remember which page is at the top and how far down it, and restore exactly that.
    const wrapsRef = useRef<HTMLElement[] | null>(null);
    const anchorRef = useRef<{ index: number; frac: number } | null>(null);
    useEffect(() => {
        wrapsRef.current = null;
    }, [doc]);
    const captureAnchor = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const wraps = (wrapsRef.current ??= Array.from(el.querySelectorAll<HTMLElement>("[data-section-wrap]")));
        if (wraps.length === 0) return;
        let lo = 0;
        let hi = wraps.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (wraps[mid].offsetTop <= el.scrollTop + 1) lo = mid;
            else hi = mid - 1;
        }
        const w = wraps[lo];
        anchorRef.current = { index: lo, frac: Math.max(0, (el.scrollTop - w.offsetTop) / Math.max(1, w.offsetHeight)) };
    }, [scrollRef]);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        el.addEventListener("scroll", captureAnchor, { passive: true });
        captureAnchor();
        return () => el.removeEventListener("scroll", captureAnchor);
    }, [scrollRef, captureAnchor, doc]);
    const prevZoom = useRef(zoom);
    useLayoutEffect(() => {
        const el = scrollRef.current;
        const anchor = anchorRef.current;
        const wraps = wrapsRef.current;
        if (el && doc.kind === "pdf" && prevZoom.current !== zoom && anchor && wraps?.[anchor.index]) {
            const w = wraps[anchor.index];
            el.scrollTop = w.offsetTop + anchor.frac * w.offsetHeight;
            el.scrollLeft *= zoom / prevZoom.current;
        }
        prevZoom.current = zoom;
    }, [zoom, doc.kind, scrollRef]);

    /* ------------------------------------------------------------ highlights */
    useLayoutEffect(() => {
        const set = { note: [] as Range[], ai: [] as Range[], active: [] as Range[], find: [] as Range[], "find-current": [] as Range[] };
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
        if (find) {
            find.matches.forEach((m, i) => {
                const root = roots.current.get(m.section);
                const range = root && rangeFromOffsets(root, m.start, m.end);
                if (range) (i === find.current ? set["find-current"] : set.find).push(range);
            });
        }
        paintHighlights(set);
    }, [annotations, activeId, rev, find]);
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
    useLayoutEffect(() => {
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
                // The page you're "on" is the one under a reading line a third of the way down the view,
                // not a sliver of the previous page still peeking in at the top.
                const box = el.getBoundingClientRect();
                const line = box.top + box.height / 3;
                const wraps = el.querySelectorAll<HTMLElement>("[data-section-wrap]");
                for (const w of wraps) {
                    if (w.getBoundingClientRect().bottom > line) {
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
                        size={doc.pageSizes[i]}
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
