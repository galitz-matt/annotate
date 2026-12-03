import { Channel, invoke } from "@tauri-apps/api/core";
import { DEFAULT_MODEL, DocStore, Settings } from "./types";

export async function readFileBytes(path: string): Promise<Uint8Array> {
    const buf = await invoke<ArrayBuffer>("read_file", { path });
    return new Uint8Array(buf);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function loadDocStore(docId: string): Promise<DocStore | null> {
    const raw = await invoke<string | null>("load_doc_store", { docId });
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as DocStore;
        return parsed.version === 1 ? parsed : null;
    } catch {
        return null;
    }
}

export async function saveDocStore(docId: string, store: DocStore): Promise<void> {
    await invoke("save_doc_store", { docId, data: JSON.stringify(store) });
}

const defaults: Settings = { model: DEFAULT_MODEL, claudePath: "", recent: [] };

export async function loadSettings(): Promise<Settings> {
    const raw = await invoke<string | null>("load_settings");
    if (!raw) return { ...defaults };
    try {
        return { ...defaults, ...JSON.parse(raw) };
    } catch {
        return { ...defaults };
    }
}

export async function saveSettings(settings: Settings): Promise<void> {
    await invoke("save_settings", { data: JSON.stringify(settings) });
}

export async function claudeStatus(customPath: string): Promise<string | null> {
    return invoke<string | null>("claude_status", { customPath: customPath || null });
}

type ChatEvent =
    | { type: "text"; text: string }
    | { type: "done" }
    | { type: "error"; message: string };

/** Streams one Claude CLI turn. Resolves when finished; rejects with the CLI's error message. */
export function claudeChat(
    opts: { system: string; prompt: string; model: string; claudePath: string },
    onText: (chunk: string) => void,
    signal?: AbortSignal
): Promise<void> {
    const requestId = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
        const channel = new Channel<ChatEvent>();
        channel.onmessage = (ev) => {
            if (ev.type === "text") onText(ev.text);
            else if (ev.type === "done") resolve();
            else reject(new Error(ev.message));
        };
        signal?.addEventListener("abort", () => {
            invoke("claude_cancel", { requestId });
        });
        invoke("claude_chat", {
            requestId,
            customPath: opts.claudePath || null,
            model: opts.model,
            system: opts.system,
            prompt: opts.prompt,
            onEvent: channel,
        }).catch(reject);
    });
}
