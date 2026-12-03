import { useEffect, useState } from "react";
import { aiStatus, ProviderStatus } from "../lib/backend";
import { describeStatus, PROVIDER_INFO as INFO } from "../lib/providers";
import { Provider, Settings } from "../lib/types";
import { Inline } from "./Inline";

/** CLIs print things like "codex-cli 0.166.0" or "2.1.335 (Claude Code)"; keep just the number. */
function cleanVersion(v: string): string {
    return v.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? v;
}

export function SettingsDialog({ settings, onSave, onClose }: { settings: Settings; onSave: (s: Settings) => void; onClose: () => void }) {
    const [draft, setDraft] = useState(settings);
    const [status, setStatus] = useState<"checking" | ProviderStatus>("checking");
    const provider = draft.provider;
    const info = INFO[provider];
    const path = provider === "codex" ? draft.codexPath : draft.claudePath;
    const model = provider === "codex" ? draft.codexModel : draft.model;

    useEffect(() => {
        setStatus("checking");
        let live = true;
        const t = setTimeout(() => {
            aiStatus(provider, path.trim())
                .then((s) => live && setStatus(s))
                .catch(() => live && setStatus({ version: null, login: null, signedIn: null, problem: null }));
        }, 250);
        return () => {
            live = false;
            clearTimeout(t);
        };
    }, [provider, path]);

    const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

    let statusClass = "";
    let statusText = "Checking…";
    if (status !== "checking") {
        const d = describeStatus(provider, status);
        statusClass = d.state === "ready" ? "good" : "bad";
        statusText = status.version
            ? `${info.cli} ${cleanVersion(status.version)}: ${d.text}`
            : d.text;
    }

    return (
        <div className="overlay" onMouseDown={onClose}>
            <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
                <h2>Settings</h2>
                <h3>AI provider</h3>
                <p className="hint">
                    Ask&nbsp;AI runs a command-line tool you already have installed, so it uses your existing subscription. Nothing is sent anywhere else.
                </p>
                <div className="segmented">
                    {(Object.keys(INFO) as Provider[]).map((p) => (
                        <button key={p} className={provider === p ? "on" : ""} onClick={() => set({ provider: p })}>
                            {INFO[p].name}
                        </button>
                    ))}
                </div>
                <div className={`status ${statusClass}`}>
                    <Inline text={statusText} />
                </div>
                <label>
                    <span>Model</span>
                    <input
                        list="models"
                        placeholder={provider === "codex" ? "Account default" : undefined}
                        value={model}
                        onChange={(e) => set(provider === "codex" ? { codexModel: e.target.value } : { model: e.target.value })}
                    />
                    <datalist id="models">
                        {info.models.map((m) => (
                            <option key={m} value={m} />
                        ))}
                    </datalist>
                    {info.modelHint && <span className="hint">{info.modelHint}</span>}
                </label>
                <label>
                    <span>
                        Path to <code>{info.cli}</code> (optional)
                    </span>
                    <input
                        placeholder="Auto-detect"
                        value={path}
                        onChange={(e) => set(provider === "codex" ? { codexPath: e.target.value } : { claudePath: e.target.value })}
                    />
                </label>
                <div className="dialog-actions">
                    <button onClick={onClose}>Cancel</button>
                    <button
                        className="primary"
                        onClick={() => {
                            onSave({
                                ...draft,
                                model: draft.model.trim() || "sonnet",
                                claudePath: draft.claudePath.trim(),
                                codexModel: draft.codexModel.trim(),
                                codexPath: draft.codexPath.trim(),
                            });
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
