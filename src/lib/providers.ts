import { useCallback, useEffect, useRef, useState } from "react";
import { aiStatus, ProviderStatus } from "./backend";
import { Provider, Settings } from "./types";

export const PROVIDER_INFO: Record<
    Provider,
    { name: string; product: string; cli: string; install: string; signIn: string; models: string[]; modelHint: string }
> = {
    claude: {
        name: "Claude (Claude Code)",
        product: "Claude Code",
        cli: "claude",
        install: "Install Claude Code from claude.com/claude-code",
        signIn: "run `claude` in a terminal and sign in with your Claude Pro or Max account",
        models: ["sonnet", "opus", "haiku", "fable"],
        modelHint: "",
    },
    codex: {
        name: "ChatGPT (Codex)",
        product: "Codex",
        cli: "codex",
        install: "Install the Codex CLI (`npm install -g @openai/codex`) or the ChatGPT desktop app",
        signIn: "run `codex login` in a terminal and choose Sign in with ChatGPT",
        models: [],
        modelHint: "Leave blank to use your account's default",
    },
};

export const OTHER: Record<Provider, Provider> = { claude: "codex", codex: "claude" };

export type ProviderStates = Record<Provider, ProviderStatus>;

/** Installed, signed in, and on a plan that includes the CLI. */
export function isReady(s: ProviderStatus): boolean {
    return !!s.version && !s.problem;
}

/** One-line state for a provider, with what to do about it. */
export function describeStatus(provider: Provider, s: ProviderStatus): { state: "ready" | "warn" | "missing"; text: string } {
    const info = PROVIDER_INFO[provider];
    if (!s.version) return { state: "missing", text: `Not installed. ${info.install}, then ${info.signIn}.` };
    if (s.problem === "notSignedIn") return { state: "warn", text: `Installed, but not signed in. To fix it, ${info.signIn}.` };
    if (s.problem === "noSubscription") {
        return {
            state: "warn",
            text: `Installed, but this account has no plan that includes ${info.product}. Upgrade the account, or sign in with a different one.`,
        };
    }
    return { state: "ready", text: s.login ?? "Ready" };
}

/**
 * Detects which AI CLIs are installed and usable. Re-checks when the custom paths change and when the
 * window regains focus (the user may have just installed one or signed in).
 */
export function useProviders(settings: Settings, enabled: boolean) {
    const [states, setStates] = useState<ProviderStates | null>(null);
    const [checking, setChecking] = useState(false);
    const seq = useRef(0);

    const refresh = useCallback(async () => {
        const mine = ++seq.current;
        setChecking(true);
        const failed: ProviderStatus = { version: null, login: null, signedIn: null, problem: null };
        const [claude, codex] = await Promise.all([
            aiStatus("claude", settings.claudePath).catch(() => failed),
            aiStatus("codex", settings.codexPath).catch(() => failed),
        ]);
        if (mine === seq.current) {
            setStates({ claude, codex });
            setChecking(false);
        }
    }, [settings.claudePath, settings.codexPath]);

    useEffect(() => {
        if (enabled) refresh();
    }, [enabled, refresh]);

    useEffect(() => {
        if (!enabled) return;
        let last = 0;
        const onFocus = () => {
            if (Date.now() - last > 2000) {
                last = Date.now();
                refresh();
            }
        };
        window.addEventListener("focus", onFocus);
        return () => window.removeEventListener("focus", onFocus);
    }, [enabled, refresh]);

    return { states, checking, refresh };
}
