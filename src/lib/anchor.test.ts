import { describe, expect, test } from "bun:test";
import { anchorFromRange, rangeFromOffsets, readableText, resolveOffsets, sectionText } from "./anchor";

function root(html: string) {
    const el = document.createElement("div");
    el.innerHTML = html;
    document.body.appendChild(el);
    return el;
}

describe("anchors", () => {
    test("round-trips a selection that spans elements", () => {
        const el = root("<p>Hello <b>brave new</b> world</p><p>Second paragraph</p>");
        const text = sectionText(el);
        const start = text.indexOf("brave");
        const end = text.indexOf("Second") + 6;
        const range = rangeFromOffsets(el, start, end)!;
        const a = anchorFromRange(range, el, 3)!;
        expect(a.exact).toBe("brave new worldSecond");
        expect(a.quote).toBe("brave new world\nSecond");
        const back = rangeFromOffsets(el, a.start, a.end)!;
        expect(back.toString()).toBe(a.exact);
    });

    test("re-finds a passage when offsets drift, using context to pick the right copy", () => {
        const a = { section: 0, start: 5, end: 8, exact: "cat", prefix: "the black ", suffix: " sat", quote: "cat" };
        const text = "a cat ran; the black cat sat down";
        expect(resolveOffsets(text, a)).toEqual({ start: text.indexOf("cat sat"), end: text.indexOf("cat sat") + 3 });
        expect(resolveOffsets("nothing here", a)).toBeNull();
    });

    test("PDF-style line breaks read as spaces", () => {
        const el = root("<span>end of line</span><br><span>next line</span>");
        const r = document.createRange();
        r.selectNodeContents(el);
        expect(readableText(r)).toBe("end of line next line");
    });
});
