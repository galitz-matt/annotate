import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "pdfjs-dist/web/pdf_viewer.css";
import type { PDFJS } from "../pdfjs";
import { TextLayerBuilder } from "../pdfviewer";
import type { PageSize } from "../lib/documents/types";

export type RegisterRoot = (section: number, el: HTMLElement | null) => void;

/* ------------------------------------------------------------------ TXT / EPUB */

export function TxtSection({ index, text, register }: { index: number; text: string; register: RegisterRoot }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        register(index, ref.current);
        return () => register(index, null);
    }, [index, register]);
    return (
        <div className="section txt-section" data-section-wrap={index}>
            <div ref={ref} className="text-root" data-section={index}>
                {text}
            </div>
        </div>
    );
}

export function EpubSection({ index, html, register }: { index: number; html: string; register: RegisterRoot }) {
    const ref = useRef<HTMLDivElement>(null);
    const markup = useMemo(() => ({ __html: html }), [html]);
    useLayoutEffect(() => {
        register(index, ref.current);
        return () => register(index, null);
    }, [index, register]);
    return (
        <div className="section epub-section" data-section-wrap={index}>
            <div ref={ref} className="text-root" data-section={index} dangerouslySetInnerHTML={markup} />
        </div>
    );
}

/* ------------------------------------------------------------------------ PDF */

type PdfSectionProps = {
    index: number;
    pdf: PDFJS.PDFDocumentProxy;
    scale: number;
    /** Page size at scale 1 (exact once measured, a guess before). */
    size: PageSize;
    /** The scrolling container, so "near the viewport" is measured against it. */
    scrollRef: React.RefObject<HTMLElement | null>;
    register: RegisterRoot;
};

/**
 * One PDF page. Memoised: the parent re-renders for unrelated reasons (highlights, menu), and a
 * page must never re-render, let alone repaint, because of that.
 */
export const PdfSection = memo(function PdfSection({ index, pdf, scale, size, scrollRef, register }: PdfSectionProps) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState(false);
    // False until this page's canvas and text layer are on screen; drives the loading indicator.
    const [ready, setReady] = useState(false);
    const markReady = useCallback(() => setReady(true), []);
    useEffect(() => {
        if (!near) setReady(false);
    }, [near]);

    // Keep pages within a few screens of the viewport rendered; far pages are cheap placeholders.
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), {
            root: scrollRef.current,
            rootMargin: "2500px 0px",
        });
        io.observe(el);
        return () => io.disconnect();
    }, [scrollRef]);

    return (
        <div
            ref={wrapRef}
            className="section pdf-section"
            data-section-wrap={index}
            style={{
                width: size.width * scale,
                height: size.height * scale,
                // pdf.js's text layer sizes itself from these (normally set by its own .pdfViewer .page).
                // Without --scale-round-* its width/height calc is invalid and the layer misaligns.
                ["--scale-factor" as string]: scale,
                ["--user-unit" as string]: 1,
                ["--total-scale-factor" as string]: scale,
                ["--scale-round-x" as string]: "1px",
                ["--scale-round-y" as string]: "1px",
            }}
        >
            {!ready && (
                <div className="page-loading" aria-label={`Loading page ${index + 1}`}>
                    <span className="spinner" />
                    <span>Page {index + 1}</span>
                </div>
            )}
            {near && <PdfPageContent index={index} pdf={pdf} scale={scale} register={register} onReady={markReady} />}
        </div>
    );
});

function PdfPageContent({
    index,
    pdf,
    scale,
    register,
    onReady,
}: {
    index: number;
    pdf: PDFJS.PDFDocumentProxy;
    scale: number;
    register: RegisterRoot;
    onReady: () => void;
}) {
    const hostRef = useRef<HTMLDivElement>(null);
    const registerRef = useRef(register);
    registerRef.current = register;
    const onReadyRef = useRef(onReady);
    onReadyRef.current = onReady;

    // The page is only unregistered when it really goes away, not on every re-render (zoom).
    useEffect(() => () => registerRef.current(index, null), [index]);

    useEffect(() => {
        let cancelled = false;
        let renderTask: PDFJS.RenderTask | null = null;
        let textLayer: InstanceType<typeof TextLayerBuilder> | null = null;

        (async () => {
            const page = await pdf.getPage(index + 1);
            if (cancelled) return;
            const viewport = page.getViewport({ scale });

            // Build the new canvas and text layer off-screen and swap them in when both are ready,
            // so the previous version stays visible (no white flash) while a page re-renders.
            const canvas = document.createElement("canvas");
            const dpr = window.devicePixelRatio || 1;
            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("Could not get 2D canvas context");

            renderTask = page.render({
                canvas,
                canvasContext: ctx,
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            });

            // pdf.js's own text layer builder: besides placing the text it adds the "end of content"
            // element and selection handling that stop drag-selections from jumping across the page.
            textLayer = new TextLayerBuilder({ pdfPage: page });
            await Promise.all([renderTask.promise, textLayer.render({ viewport } as Parameters<TextLayerBuilder["render"]>[0])]);
            if (cancelled) return;
            const layer = textLayer.div;
            layer.dataset.section = String(index);

            hostRef.current?.replaceChildren(canvas, layer);
            registerRef.current(index, layer);
            onReadyRef.current();
        })().catch((e) => {
            if (e?.name !== "RenderingCancelledException" && !cancelled) console.error(`PDF page ${index + 1}:`, e);
        });

        return () => {
            cancelled = true;
            renderTask?.cancel();
            textLayer?.cancel();
        };
    }, [pdf, index, scale]);

    return <div ref={hostRef} className="pdf-page-host" />;
}
