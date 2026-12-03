import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef, useState } from "react";
import { Reader } from "./components/Reader";
import { SettingsDialog } from "./components/SettingsDialog";
import { Welcome } from "./components/Welcome";
import { loadSettings, saveSettings } from "./lib/backend";
import { OpenedDoc, openDocument } from "./lib/documents/load";
import { DEFAULT_MODEL, Settings } from "./lib/types";

function App() {
    const [settings, setSettings] = useState<Settings>({ provider: "claude", model: DEFAULT_MODEL, claudePath: "", codexModel: "", codexPath: "", recent: [] });
    const settingsLoaded = useRef(false);
    const [opened, setOpened] = useState<OpenedDoc | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showSettings, setShowSettings] = useState(false);

    useEffect(() => {
        loadSettings().then((s) => {
            setSettings(s);
            settingsLoaded.current = true;
        });
    }, []);

    const persist = useCallback((next: Settings) => {
        setSettings(next);
        saveSettings(next).catch((e) => console.error("Failed to save settings:", e));
    }, []);

    const openPath = useCallback(
        async (path: string) => {
            setBusy(true);
            setError(null);
            try {
                const result = await openDocument(path);
                setOpened(result);
                const recent = [
                    { path, title: result.doc.title, openedAt: Date.now() },
                    ...settings.recent.filter((r) => r.path !== path),
                ].slice(0, 8);
                persist({ ...settings, recent });
            } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
            } finally {
                setBusy(false);
            }
        },
        [settings, persist]
    );

    const pick = useCallback(async () => {
        const path = await open({
            multiple: false,
            directory: false,
            filters: [{ name: "Documents", extensions: ["pdf", "epub", "txt"] }],
        });
        if (typeof path === "string") openPath(path);
    }, [openPath]);

    // Drag & drop a file onto the window.
    const openRef = useRef(openPath);
    openRef.current = openPath;
    useEffect(() => {
        const un = getCurrentWebview().onDragDropEvent((e) => {
            if (e.payload.type === "drop" && e.payload.paths[0]) openRef.current(e.payload.paths[0]);
        });
        return () => {
            un.then((f) => f());
        };
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "o") {
                e.preventDefault();
                pick();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [pick]);

    return (
        <div className="app">
            <header className="topbar" data-tauri-drag-region>
                <button onClick={pick} disabled={busy}>
                    Open…
                </button>
                {opened && (
                    <button onClick={() => setOpened(null)} title="Close document">
                        Close
                    </button>
                )}
                <span className="spacer" />
                {busy && <span className="hint">Loading…</span>}
                <button onClick={() => setShowSettings(true)}>Settings</button>
            </header>
            {opened ? (
                <Reader key={opened.docId} opened={opened} settings={settings} />
            ) : (
                <Welcome recent={settings.recent} onOpen={openPath} onPick={pick} error={error} />
            )}
            {showSettings && <SettingsDialog settings={settings} onSave={persist} onClose={() => setShowSettings(false)} />}
        </div>
    );
}

export default App;
