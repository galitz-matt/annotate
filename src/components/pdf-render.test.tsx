import { beforeEach, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

let renders = 0;
const PAGES = 6;

mock.module("../pdfjs", () => ({
    PDFJS: {
        TextLayer: class {
            constructor(public o: { container: HTMLElement }) {}
            async render() {
                const s = document.createElement("span");
                s.textContent = "hello world";
                this.o.container.append(s);
            }
            cancel() {}
        },
    },
}));
mock.module("../lib/highlights", () => ({ paintHighlights() {}, clearHighlights() {} }));
mock.module("pdfjs-dist/web/pdf_viewer.css", () => ({}));

const fakePdf = {
    numPages: PAGES,
    getPage: async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
        render: () => {
            renders++;
            return { promise: Promise.resolve(), cancel() {} };
        },
        getTextContent: async () => ({ items: [] }),
    }),
};

beforeEach(() => {
    renders = 0;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).IntersectionObserver = class {
        constructor(public cb: (e: { isIntersecting: boolean }[]) => void) {}
        observe() { this.cb([{ isIntersecting: true }]); }
        disconnect() {}
    };
    HTMLCanvasElement.prototype.getContext = (() => ({})) as any;
});

describe("pdf page rendering", () => {
    test("each page renders once, and once more per zoom change", async () => {
        const { DocumentView } = await import("./DocumentView");
        const doc: any = { kind: "pdf", pdf: fakePdf, sectionCount: PAGES, pageSizes: Array.from({ length: PAGES }, () => ({ width: 600, height: 800 })), title: "t", sectionLabel: String, sectionText: async () => "" };
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        const view = (zoom: number) => (
            <DocumentView doc={doc} annotations={[]} activeId={null} zoom={zoom} scrollRef={{ current: null }} nav={null} onCreate={() => {}} onOpenAnnotation={() => {}} onProgress={() => {}} />
        );
        const settle = async () => {
            for (let i = 0; i < 15; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
        };

        await act(async () => root.render(view(1)));
        await settle();
        // Before the fix this loop re-rendered every page continuously ("Maximum update depth exceeded").
        expect(renders).toBe(PAGES);
        expect(host.querySelectorAll(".textLayer").length).toBe(PAGES);
        // pdf.js sizes (and rotates) its text layer from these; without them it misaligns on rotated pages.
        const wrap = host.querySelector(".pdf-section") as HTMLElement;
        for (const v of ["--scale-round-x", "--scale-round-y", "--total-scale-factor"]) {
            expect(wrap.style.getPropertyValue(v)).not.toBe("");
        }

        // Zooming re-renders each page exactly once, and the old content stays until the new is ready.
        await act(async () => root.render(view(1.5)));
        await settle();
        expect(renders).toBe(PAGES * 2);
        expect(host.querySelectorAll("canvas").length).toBe(PAGES);
    });
});
