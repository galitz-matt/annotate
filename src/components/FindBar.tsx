import { useEffect, useRef } from "react";

type Props = {
    query: string;
    onQuery: (q: string) => void;
    /** Number of matches (0 if none or still searching). */
    count: number;
    /** Zero-based index of the focused match. */
    current: number;
    searching: boolean;
    truncated: boolean;
    tooShort: boolean;
    onNext: () => void;
    onPrev: () => void;
    onClose: () => void;
    /** Bumped to refocus and select the input (⌘F while already open). */
    focusToken: number;
};

export function FindBar({ query, onQuery, count, current, searching, truncated, tooShort, onNext, onPrev, onClose, focusToken }: Props) {
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        ref.current?.focus();
        ref.current?.select();
    }, [focusToken]);

    let status = "";
    if (tooShort) status = query.trim() ? "Type at least 2 characters" : "";
    else if (searching && count === 0) status = "Searching…";
    else if (count === 0) status = "No matches";
    else status = `${current + 1} of ${count}${truncated ? "+" : ""}${searching ? " …" : ""}`;

    return (
        <div className="find-bar" role="search">
            <input
                ref={ref}
                type="search"
                placeholder="Find in document"
                value={query}
                spellCheck={false}
                onChange={(e) => onQuery(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        (e.shiftKey ? onPrev : onNext)();
                    } else if (e.key === "Escape") {
                        e.preventDefault();
                        onClose();
                    }
                }}
            />
            <span className={`find-status ${count === 0 && !tooShort && !searching ? "none" : ""}`}>{status}</span>
            <button onClick={onPrev} disabled={count === 0} title="Previous match (⇧⌘G)">
                ↑
            </button>
            <button onClick={onNext} disabled={count === 0} title="Next match (⌘G)">
                ↓
            </button>
            <button onClick={onClose} title="Close (Esc)">
                ✕
            </button>
        </div>
    );
}
