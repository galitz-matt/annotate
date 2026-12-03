import { useEffect, useState } from "react";
import { aiStatus, ProviderStatus } from "../lib/backend";
import { Provider, Settings } from "../lib/types";

const INFO: Record<Provider, { name: string; cli: string; install: string; models: string[]; modelHint: string }> = {
    claude: {
        name: "Claude (Claude Code)",
        cli: "claude",
        install: "Install Claude Code, then run `claude` once in a terminal to sign in",
        models: ["sonnet", "opus", "haiku", "fable"],
        modelHint: "",
    },
    codex: {
        name: "ChatGPT (Codex)",
        cli: "codex",
        install: "Install the Codex CLI (or the ChatGPT desktop app), then run `codex login` and choose Sign in with ChatGPT",
        models: [],
        modelHint: "Leave blank to use your account's default",
    },
};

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
                .catch(() => live && setStatus({ version: null, login: null, signedIn: null }));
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
        if (!status.version) {
            statusClass = "bad";
            statusText = `${info.cli} not found. ${info.install}, or set the path below.`;
        } else if (status.signedIn === false) {
            statusClass = "bad";
            statusText = `Found ${info.cli} ${cleanVersion(status.version)}, but it isn't signed in. ${info.install}.`;
        } else {
            statusClass = "good";
            statusText = `Found ${info.cli} ${cleanVersion(status.version)}${status.signedIn && status.login ? ` — ${status.login}` : ""}`;
        }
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
                <div className={`status ${statusClass}`}>{statusText}</div>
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
