import { useEffect, useRef, useState } from "react";
import type { DocKind } from "../lib/types";

const NOUN: Record<DocKind, string> = { pdf: "Page", epub: "Section", txt: "Part" };

/** "Page 14 / 262". Click (or ⌘J) to type a page number and jump there. */
export function PageIndicator({
    kind,
    section,
    total,
    onJump,
    focusToken,
}: {
    kind: DocKind;
    /** Zero-based. */
    section: number;
    total: number;
    onJump: (section: number) => void;
    focusToken: number;
}) {
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState("");
    const input = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (focusToken > 0) {
            setText(String(section + 1));
            setEditing(true);
        }
        // Only react to the shortcut, not to every scroll.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusToken]);
    useEffect(() => {
        if (editing) input.current?.select();
    }, [editing]);

    if (total <= 1) return null;

    const commit = () => {
        const n = parseInt(text, 10);
        setEditing(false);
        if (Number.isFinite(n)) onJump(Math.min(total, Math.max(1, n)) - 1);
    };

    if (editing) {
        return (
            <span className="page-indicator editing">
                {NOUN[kind]}{" "}
                <input
                    ref={input}
                    value={text}
                    inputMode="numeric"
                    autoFocus
                    onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
                    onBlur={commit}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") commit();
                        else if (e.key === "Escape") setEditing(false);
                    }}
                />{" "}
                / {total}
            </span>
        );
    }
    return (
        <button className="page-indicator" onClick={() => { setText(String(section + 1)); setEditing(true); }} title="Go to… (⌘J)">
            {NOUN[kind]} {section + 1} / {total}
        </button>
    );
}
