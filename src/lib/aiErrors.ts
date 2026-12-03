import { AiError } from "./backend";
import { OTHER, PROVIDER_INFO } from "./providers";
import { Provider } from "./types";

export type FriendlyError = {
    title: string;
    body: string;
    /** The CLI's own message, for people who want the detail. */
    detail?: string;
    /** Whether opening Settings helps (switching provider or fixing a path). */
    settingsHelps: boolean;
    /** Plain transient failures are worth a Retry button. */
    retryable: boolean;
};

function resetText(resetsAt: number | null, now = Date.now()): string {
    if (!resetsAt) return "";
    const ms = resetsAt * 1000 - now;
    if (ms <= 0) return " It should have reset already, so try again now.";
    const mins = Math.ceil(ms / 60000);
    const rel = mins >= 120 ? `${Math.round(mins / 60)} hours` : mins >= 60 ? `1 hour ${mins - 60} min` : `${mins} min`;
    const at = new Date(resetsAt * 1000);
    const sameDay = at.toDateString() === new Date(now).toDateString();
    const when = at.toLocaleString(undefined, sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
    return ` It resets ${sameDay ? "at" : "on"} ${when} (in ${rel}).`;
}

/** Turns a failed AI turn into something a person can act on. */
export function describeAiError(err: unknown, fallbackProvider: Provider, now = Date.now()): FriendlyError {
    if (!(err instanceof AiError)) {
        const message = err instanceof Error ? err.message : String(err);
        return { title: "Something went wrong", body: message.slice(0, 400), settingsHelps: false, retryable: true };
    }
    const provider = err.provider ?? fallbackProvider;
    const info = PROVIDER_INFO[provider];
    const other = PROVIDER_INFO[OTHER[provider]];
    const detail = err.message && err.message.length < 600 ? err.message : err.message?.slice(0, 600);
    switch (err.kind) {
        case "usageLimit":
            return {
                title: `You've reached your ${info.product} usage limit`,
                body: `Your ${provider === "claude" ? "Claude" : "ChatGPT"} plan's usage allowance is used up for now.${resetText(err.resetsAt, now)} You can wait, or switch to ${other.name} in Settings.`,
                detail,
                settingsHelps: true,
                retryable: false,
            };
        case "noSubscription":
            return {
                title: `No plan that includes ${info.product}`,
                body: `This ${provider === "claude" ? "Claude" : "ChatGPT"} account doesn't have an active subscription that covers ${info.product}. Subscribe or upgrade the account, sign in with a different one, or switch to ${other.name} in Settings.`,
                detail,
                settingsHelps: true,
                retryable: false,
            };
        case "notSignedIn":
            return {
                title: `${info.product} isn't signed in`,
                body: `To fix it, ${info.signIn}, then try again. If you've been signed in a while, your session may have expired.`,
                detail,
                settingsHelps: true,
                retryable: true,
            };
        case "notInstalled":
            return {
                title: `${info.product} isn't installed`,
                body: `${info.install}, then ${info.signIn}. Or switch to ${other.name} in Settings.`,
                settingsHelps: true,
                retryable: true,
            };
        default:
            return { title: "Something went wrong", body: (detail ?? "Unknown error").slice(0, 400), settingsHelps: false, retryable: true };
    }
}
