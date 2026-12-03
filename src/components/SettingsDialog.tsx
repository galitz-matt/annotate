import { useEffect, useState } from "react";
import {
    ACCENTS,
    applyAppearance,
    HIGHLIGHTS,
    READER_FONTS,
    READER_SIZE_RANGE,
    READER_WIDTHS,
    Swatch,
} from "../lib/appearance";
import { aiStatus, ProviderStatus } from "../lib/backend";
import { describeStatus, PROVIDER_INFO as INFO } from "../lib/providers";
import { Appearance, DEFAULT_APPEARANCE, PageStyle, Provider, ReaderFont, ReaderWidth, Settings, Theme } from "../lib/types";
import { Inline } from "./Inline";

/** CLIs print things like "codex-cli 0.166.0" or "2.1.335 (Claude Code)"; keep just the number. */
function cleanVersion(v: string): string {
    return v.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? v;
}

type Tab = "ai" | "appearance";

export function SettingsDialog({ settings, onSave, onClose }: { settings: Settings; onSave: (s: Settings) => void; onClose: () => void }) {
    const [draft, setDraft] = useState(settings);
    const [tab, setTab] = useState<Tab>("ai");

    // Appearance previews live while the dialog is open; closing without saving puts the saved look back.
    useEffect(() => {
        applyAppearance(draft.appearance);
    }, [draft.appearance]);
    const close = () => {
        applyAppearance(settings.appearance);
        onClose();
    };

    const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

    return (
        <div className="overlay" onMouseDown={close}>
            <div className="dialog settings" onMouseDown={(e) => e.stopPropagation()}>
                <h2>Settings</h2>
                <div className="segmented" role="tablist">
                    <button role="tab" aria-selected={tab === "ai"} className={tab === "ai" ? "on" : ""} onClick={() => setTab("ai")}>
                        AI
                    </button>
                    <button role="tab" aria-selected={tab === "appearance"} className={tab === "appearance" ? "on" : ""} onClick={() => setTab("appearance")}>
                        Appearance
                    </button>
                </div>

                <div className="dialog-body">
                    {tab === "ai" ? <AiTab draft={draft} set={set} /> : <AppearanceTab value={draft.appearance} onChange={(appearance) => set({ appearance })} />}
                </div>

                <div className="dialog-actions">
                    <button onClick={close}>Cancel</button>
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

/* ------------------------------------------------------------------------ AI */

function AiTab({ draft, set }: { draft: Settings; set: (patch: Partial<Settings>) => void }) {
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

    let statusClass = "";
    let statusText = "Checking…";
    if (status !== "checking") {
        const d = describeStatus(provider, status);
        statusClass = d.state === "ready" ? "good" : "bad";
        statusText = status.version ? `${info.cli} ${cleanVersion(status.version)}: ${d.text}` : d.text;
    }

    return (
        <>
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
        </>
    );
}

/* ---------------------------------------------------------------- Appearance */

function Choice<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
    return (
        <div className="segmented" role="radiogroup" aria-label={label}>
            {options.map((o) => (
                <button key={o.id} role="radio" aria-checked={value === o.id} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>
                    {o.label}
                </button>
            ))}
        </div>
    );
}

function Swatches({ value, options, onChange, label, dark }: { value: string; options: Swatch[]; onChange: (id: string) => void; label: string; dark?: boolean }) {
    return (
        <div className="swatches" role="radiogroup" aria-label={label}>
            {options.map((o) => (
                <button
                    key={o.id}
                    role="radio"
                    aria-checked={value === o.id}
                    aria-label={o.name}
                    title={o.name}
                    className={`swatch ${value === o.id ? "on" : ""}`}
                    style={{ background: dark ? o.dark : o.light }}
                    onClick={() => onChange(o.id)}
                />
            ))}
        </div>
    );
}

function AppearanceTab({ value, onChange }: { value: Appearance; onChange: (a: Appearance) => void }) {
    const set = (patch: Partial<Appearance>) => onChange({ ...value, ...patch });
    const isDefault = JSON.stringify(value) === JSON.stringify(DEFAULT_APPEARANCE);

    return (
        <>
            <h3>Theme</h3>
            <Choice<Theme>
                label="Theme"
                value={value.theme}
                onChange={(theme) => set({ theme })}
                options={[
                    { id: "system", label: "Match system" },
                    { id: "light", label: "Light" },
                    { id: "dark", label: "Dark" },
                ]}
            />
            <div className="row">
                <span>Accent colour</span>
                <Swatches label="Accent colour" value={value.accent} options={ACCENTS} onChange={(accent) => set({ accent })} />
            </div>

            <h3>Highlights</h3>
            <div className="row">
                <span>
                    Notes <span className="hint">✎</span>
                </span>
                <Swatches label="Note highlight colour" value={value.noteColor} options={HIGHLIGHTS} onChange={(noteColor) => set({ noteColor })} />
            </div>
            <div className="row">
                <span>
                    AI chats <span className="hint">✦</span>
                </span>
                <Swatches label="AI chat highlight colour" value={value.aiColor} options={HIGHLIGHTS} onChange={(aiColor) => set({ aiColor })} />
            </div>
            <p className="preview-line">
                A <mark className="hl-note">noted passage</mark> and a <mark className="hl-ai">passage with an AI chat</mark>.
            </p>

            <h3>Reading (EPUB and text files)</h3>
            <div className="row">
                <span>Font</span>
            </div>
            <Choice<ReaderFont>
                label="Font"
                value={value.readerFont}
                onChange={(readerFont) => set({ readerFont })}
                options={(Object.keys(READER_FONTS) as ReaderFont[]).map((id) => ({ id, label: READER_FONTS[id].label }))}
            />
            <div className="row">
                <span>Text size</span>
                <span className="slider">
                    <input
                        type="range"
                        min={READER_SIZE_RANGE.min}
                        max={READER_SIZE_RANGE.max}
                        value={value.readerSize}
                        onChange={(e) => set({ readerSize: Number(e.target.value) })}
                        aria-label="Text size"
                    />
                    <span className="hint">{value.readerSize}px</span>
                </span>
            </div>
            <div className="row">
                <span>Line width</span>
            </div>
            <Choice<ReaderWidth>
                label="Line width"
                value={value.readerWidth}
                onChange={(readerWidth) => set({ readerWidth })}
                options={(Object.keys(READER_WIDTHS) as ReaderWidth[]).map((id) => ({ id, label: READER_WIDTHS[id].label }))}
            />
            <p className="reader-preview" style={{ fontFamily: READER_FONTS[value.readerFont].stack, fontSize: value.readerSize }}>
                The quick brown fox jumps over the lazy dog.
            </p>

            <h3>PDF pages</h3>
            <Choice<PageStyle>
                label="Page style"
                value={value.pageStyle}
                onChange={(pageStyle) => set({ pageStyle })}
                options={[
                    { id: "normal", label: "Normal" },
                    { id: "dark", label: "Dark" },
                    { id: "sepia", label: "Sepia" },
                ]}
            />
            <p className="hint">Dark inverts the page; selection and highlights still work.</p>

            <button className="link" onClick={() => onChange(DEFAULT_APPEARANCE)} disabled={isDefault}>
                Reset appearance to defaults
            </button>
        </>
    );
}
