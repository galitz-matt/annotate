import JSZip from "jszip";
import { readableText } from "../anchor";
import { EpubDoc } from "./types";

function resolvePath(base: string, href: string): string {
    const clean = decodeURIComponent(href.split("#")[0]);
    const parts = (clean.startsWith("/") ? clean.slice(1) : base.replace(/[^/]*$/, "") + clean).split("/");
    const out: string[] = [];
    for (const p of parts) {
        if (p === "..") out.pop();
        else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
}

function parseXml(text: string): Document {
    return new DOMParser().parseFromString(text, "application/xml");
}

const MIME: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    svg: "image/svg+xml", webp: "image/webp",
};

export async function loadEpub(bytes: Uint8Array, fallbackTitle: string): Promise<EpubDoc> {
    const zip = await JSZip.loadAsync(bytes);
    const read = async (path: string) => {
        const f = zip.file(path);
        return f ? f.async("string") : null;
    };

    const container = await read("META-INF/container.xml");
    const opfPath = container && parseXml(container).querySelector("rootfile")?.getAttribute("full-path");
    if (!opfPath) throw new Error("Not a valid EPUB (no package document).");
    const opfText = await read(opfPath);
    if (!opfText) throw new Error("Not a valid EPUB (missing package document).");
    const opf = parseXml(opfText);

    const title = Array.from(opf.getElementsByTagName("*")).find((e) => e.localName === "title")?.textContent?.trim() || fallbackTitle;
    const manifest = new Map<string, { href: string; type: string }>();
    opf.querySelectorAll("manifest > item").forEach((it) => {
        manifest.set(it.getAttribute("id") ?? "", {
            href: it.getAttribute("href") ?? "",
            type: it.getAttribute("media-type") ?? "",
        });
    });

    // Table of contents labels (EPUB3 nav or EPUB2 ncx), keyed by file path.
    const tocLabels = new Map<string, string>();
    try {
        for (const item of manifest.values()) {
            const path = resolvePath(opfPath, item.href);
            if (item.type === "application/x-dtbncx+xml") {
                const ncx = parseXml((await read(path)) ?? "");
                ncx.querySelectorAll("navPoint").forEach((np) => {
                    const label = np.querySelector("navLabel > text")?.textContent?.trim();
                    const src = np.querySelector("content")?.getAttribute("src");
                    if (label && src) {
                        const p = resolvePath(path, src);
                        if (!tocLabels.has(p)) tocLabels.set(p, label);
                    }
                });
            }
        }
        for (const [, item] of manifest) {
            const props = opf.querySelector(`manifest > item[href="${item.href}"]`)?.getAttribute("properties");
            if (props?.includes("nav")) {
                const path = resolvePath(opfPath, item.href);
                const nav = new DOMParser().parseFromString((await read(path)) ?? "", "text/html");
                nav.querySelectorAll("nav a[href]").forEach((a) => {
                    const p = resolvePath(path, a.getAttribute("href") ?? "");
                    const label = a.textContent?.trim();
                    if (label && !tocLabels.has(p)) tocLabels.set(p, label);
                });
            }
        }
    } catch {
        /* labels are best-effort */
    }

    const chapters: { title: string; html: string }[] = [];
    const itemrefs = Array.from(opf.querySelectorAll("spine > itemref"));
    for (const ref of itemrefs) {
        const item = manifest.get(ref.getAttribute("idref") ?? "");
        if (!item || !/html|xml/.test(item.type)) continue;
        const path = resolvePath(opfPath, item.href);
        const raw = await read(path);
        if (!raw) continue;

        const doc = new DOMParser().parseFromString(raw, "text/html");
        const body = doc.body;
        body.querySelectorAll("script, style, link, iframe, object, embed, form, meta, title").forEach((e) => e.remove());
        body.querySelectorAll("*").forEach((el) => {
            for (const attr of Array.from(el.attributes)) {
                if (attr.name.startsWith("on") || attr.name === "style" || attr.name === "class" || attr.name === "id") {
                    el.removeAttribute(attr.name);
                }
            }
        });
        // Links never navigate the app window.
        body.querySelectorAll("a").forEach((a) => a.removeAttribute("href"));

        // Inline images as data URLs (blob URLs would also work, data URLs survive reloads).
        const imgs = Array.from(body.querySelectorAll("img, image"));
        for (const img of imgs) {
            const attr = img.hasAttribute("src") ? "src" : img.hasAttribute("href") ? "href" : "xlink:href";
            const src = img.getAttribute(attr);
            if (!src || src.startsWith("data:")) continue;
            const file = zip.file(resolvePath(path, src));
            if (!file) {
                img.remove();
                continue;
            }
            const ext = src.split(".").pop()?.toLowerCase() ?? "";
            const b64 = await file.async("base64");
            img.setAttribute(attr, `data:${MIME[ext] ?? "application/octet-stream"};base64,${b64}`);
        }

        const hasText = (body.textContent ?? "").trim().length > 0;
        if (!hasText && imgs.length === 0) continue;
        const heading = body.querySelector("h1, h2, h3")?.textContent?.trim();
        chapters.push({
            title: tocLabels.get(path) || heading || `Section ${chapters.length + 1}`,
            html: body.innerHTML,
        });
    }
    if (chapters.length === 0) throw new Error("This EPUB has no readable content.");

    return {
        kind: "epub",
        title,
        chapters,
        sectionCount: chapters.length,
        sectionLabel: (i) => chapters[i].title.slice(0, 80),
        domText: async (i) => {
            const div = document.createElement("div");
            div.innerHTML = chapters[i].html;
            return div.textContent ?? "";
        },
        sectionText: async (i) => {
            const div = document.createElement("div");
            div.innerHTML = chapters[i].html;
            const r = document.createRange();
            r.selectNodeContents(div);
            return readableText(r);
        },
    };
}
