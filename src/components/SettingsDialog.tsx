import { useEffect, useState } from "react";
import { claudeStatus } from "../lib/backend";
import { Settings } from "../lib/types";

export function SettingsDialog({ settings, onSave, onClose }: { settings: Settings; onSave: (s: Settings) => void; onClose: () => void }) {
    const [model, setModel] = useState(settings.model);
    const [path, setPath] = useState(settings.claudePath);
    const [status, setStatus] = useState<"checking" | { version: string } | "missing">("checking");

    useEffect(() => {
        setStatus("checking");
        const t = setTimeout(() => {
            claudeStatus(path.trim()).then((v) => setStatus(v ? { version: v } : "missing"));
        }, 250);
        return () => clearTimeout(t);
    }, [path]);

    return (
        <div className="overlay" onMouseDown={onClose}>
            <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
                <h2>Settings</h2>
                <h3>AI: Claude Code</h3>
                <p className="hint">
                    Ask&nbsp;AI runs your installed <code>claude</code> CLI, so it uses the account you're already signed in with there. Nothing is sent
                    anywhere else.
                </p>
                <div className={`status ${status === "missing" ? "bad" : status === "checking" ? "" : "good"}`}>
                    {status === "checking" && "Checking for Claude Code…"}
                    {status === "missing" && "Claude Code not found. Install it, run `claude` once in a terminal to sign in, or set the path below."}
                    {typeof status === "object" && `Found Claude Code ${status.version}`}
                </div>
                <label>
                    Model
                    <input list="models" value={model} onChange={(e) => setModel(e.target.value)} />
                    <datalist id="models">
                        <option value="sonnet" />
                        <option value="opus" />
                        <option value="haiku" />
                        <option value="fable" />
                    </datalist>
                </label>
                <label>
                    Path to <code>claude</code> (optional)
                    <input placeholder="Auto-detect" value={path} onChange={(e) => setPath(e.target.value)} />
                </label>
                <div className="dialog-actions">
                    <button onClick={onClose}>Cancel</button>
                    <button
                        className="primary"
                        onClick={() => {
                            onSave({ ...settings, model: model.trim() || "sonnet", claudePath: path.trim() });
                            onClose();
                        }}
                    >
                        Save
                    </button>
                </div>
            </div>
        </div>
    );
}
