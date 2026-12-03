import { Settings } from "../lib/types";

export function Welcome({
    recent,
    onOpen,
    onPick,
    error,
    checking = false,
    notice = null,
}: {
    recent: Settings["recent"];
    onOpen: (path: string) => void;
    onPick: () => void;
    error: string | null;
    /** Still looking for the AI CLIs, so opening is not allowed yet. */
    checking?: boolean;
    notice?: string | null;
}) {
    return (
        <div className="welcome">
            <h1>Annotate</h1>
            <p>Read PDF, EPUB and text files. Highlight a passage to add a note or talk it through with AI.</p>
            <button className="primary big" onClick={onPick} disabled={checking}>
                {checking ? "Checking for Claude Code and Codex…" : "Open a document…"}
            </button>
            <p className="hint">or drop a file anywhere in this window</p>
            {notice && <p className="hint">{notice}</p>}
            {error && <p className="error-text">{error}</p>}
            {recent.length > 0 && (
                <div className="recent">
                    <h3>Recent</h3>
                    {recent.map((r) => (
                        <button key={r.path} onClick={() => onOpen(r.path)} title={r.path} disabled={checking}>
                            {r.title}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
