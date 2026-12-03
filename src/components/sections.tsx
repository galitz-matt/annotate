import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "pdfjs-dist/web/pdf_viewer.css";
import { PDFJS } from "../pdfjs";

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

export type PageSize = { width: number; height: number };

type PdfSectionProps = {
    index: number;
    pdf: PDFJS.PDFDocumentProxy;
    scale: number;
    /** Size at scale 1 of a typical page, used for placeholders before the page loads. */
    defaultSize: PageSize;
    register: RegisterRoot;
};

export function PdfSection({ index, pdf, scale, defaultSize, register }: PdfSectionProps) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const [near, setNear] = useState(false);
    const [size, setSize] = useState<PageSize | null>(null);

    // Only keep pages near the viewport rendered; far pages are just sized placeholders.
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "1500px 0px" });
        io.observe(el);
        return () => io.disconnect();
    }, []);

    const w = (size?.width ?? defaultSize.width) * scale;
    const h = (size?.height ?? defaultSize.height) * scale;

    return (
        <div
            ref={wrapRef}
            className="section pdf-section"
            data-section-wrap={index}
            style={{ width: w, height: h, ["--scale-factor" as string]: scale, ["--total-scale-factor" as string]: scale }}
        >
            {near && (
                <PdfPageContent
                    index={index}
                    pdf={pdf}
                    scale={scale}
                    register={register}
                    onSize={(s) => setSize((prev) => (prev && prev.width === s.width && prev.height === s.height ? prev : s))}
                />
            )}
        </div>
    );
}

function PdfPageContent({
    index,
    pdf,
    scale,
    register,
    onSize,
}: {
    index: number;
    pdf: PDFJS.PDFDocumentProxy;
    scale: number;
    register: RegisterRoot;
    onSize: (s: PageSize) => void;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const textRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let cancelled = false;
        let renderTask: PDFJS.RenderTask | null = null;
        let textLayer: InstanceType<typeof PDFJS.TextLayer> | null = null;
        const canvas = canvasRef.current!;
        const container = textRef.current!;

        (async () => {
            const page = await pdf.getPage(index + 1);
            if (cancelled) return;
            const base = page.getViewport({ scale: 1 });
            onSize({ width: base.width, height: base.height });
            const viewport = page.getViewport({ scale });

            const dpr = window.devicePixelRatio || 1;
            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);
            canvas.style.width = `${viewport.width}px`;
            canvas.style.height = `${viewport.height}px`;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("Could not get 2D canvas context");

            renderTask = page.render({
                canvas,
                canvasContext: ctx,
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            });
            const textContent = await page.getTextContent();
            if (cancelled) return;
            container.replaceChildren();
            textLayer = new PDFJS.TextLayer({ textContentSource: textContent, container, viewport });
            await textLayer.render();
            if (cancelled) return;
            // Text exists now, so annotations on this page can be painted.
            register(index, container);
            await renderTask.promise;
        })().catch((e) => {
            if (e?.name !== "RenderingCancelledException" && !cancelled) console.error(`PDF page ${index + 1}:`, e);
        });

        return () => {
            cancelled = true;
            renderTask?.cancel();
            textLayer?.cancel();
            register(index, null);
        };
    }, [pdf, index, scale, register, onSize]);

    return (
        <>
            <canvas ref={canvasRef} />
            <div ref={textRef} className="textLayer" data-section={index} />
        </>
    );
}
