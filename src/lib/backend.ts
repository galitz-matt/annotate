import { Channel, invoke } from "@tauri-apps/api/core";
import { DEFAULT_APPEARANCE, DEFAULT_MODEL, DEFAULT_UI, DocStore, Provider, Settings } from "./types";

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

const defaults: Settings = {
    provider: "claude",
    model: DEFAULT_MODEL,
    claudePath: "",
    codexModel: "",
    codexPath: "",
    recent: [],
    appearance: DEFAULT_APPEARANCE,
    ui: DEFAULT_UI,
};

/** Fills in anything missing, so settings saved by an older version (no appearance yet) still load. */
export function mergeSettings(saved: Partial<Settings> | null | undefined): Settings {
    return {
        ...defaults,
        ...saved,
        appearance: { ...DEFAULT_APPEARANCE, ...saved?.appearance },
        ui: { ...DEFAULT_UI, ...saved?.ui },
    };
}

export async function loadSettings(): Promise<Settings> {
    const raw = await invoke<string | null>("load_settings");
    if (!raw) return mergeSettings(null);
    try {
        return mergeSettings(JSON.parse(raw));
    } catch {
        return mergeSettings(null);
    }
}

export async function saveSettings(settings: Settings): Promise<void> {
    await invoke("save_settings", { data: JSON.stringify(settings) });
}

export type ProviderStatus = {
    version: string | null;
    login: string | null;
    signedIn: boolean | null;
    /** Installed but not usable yet. */
    problem: "notSignedIn" | "noSubscription" | null;
};

export type AiErrorKind = "notInstalled" | "notSignedIn" | "noSubscription" | "usageLimit" | "other";

/** A failed AI turn, classified by the backend so the UI can explain it. */
export class AiError extends Error {
    constructor(
        message: string,
        public kind: AiErrorKind,
        public provider: Provider,
        /** Epoch seconds when a usage limit resets, if the CLI said so. */
        public resetsAt: number | null
    ) {
        super(message);
    }
}

export async function aiStatus(provider: Provider, customPath: string): Promise<ProviderStatus> {
    return invoke<ProviderStatus>("ai_status", { provider, customPath: customPath || null });
}

type ChatEvent =
    | { type: "text"; text: string }
    | { type: "done" }
    | { type: "error"; message: string; kind: AiErrorKind; resetsAt: number | null };

/** Streams one CLI turn. Resolves when finished; rejects with the CLI's error message. */
export function aiChat(
    opts: { provider: Provider; system: string; prompt: string; model: string; path: string },
    onText: (chunk: string) => void,
    signal?: AbortSignal
): Promise<void> {
    const requestId = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
        const channel = new Channel<ChatEvent>();
        channel.onmessage = (ev) => {
            if (ev.type === "text") onText(ev.text);
            else if (ev.type === "done") resolve();
            else reject(new AiError(ev.message, ev.kind, opts.provider, ev.resetsAt));
        };
        signal?.addEventListener("abort", () => {
            invoke("ai_cancel", { requestId });
        });
        invoke("ai_chat", {
            requestId,
            provider: opts.provider,
            customPath: opts.path || null,
            model: opts.model,
            system: opts.system,
            prompt: opts.prompt,
            onEvent: channel,
        }).catch(reject);
    });
}
