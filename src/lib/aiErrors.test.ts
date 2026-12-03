import { describe, expect, mock, test } from "bun:test";

// backend.ts talks to Tauri; the error class is all these tests need.
mock.module("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: async () => null }));

const { AiError } = await import("./backend");
const { describeAiError } = await import("./aiErrors");
const { describeStatus, isReady } = await import("./providers");

const NOW = new Date("2026-12-02T12:00:00").getTime();
const at = (mins: number) => Math.floor(NOW / 1000) + mins * 60;

describe("describeAiError", () => {
    test("usage limit says so, gives the reset time, and offers the other provider", () => {
        const f = describeAiError(new AiError("5-hour limit reached", "usageLimit", "claude", at(95)), "claude", NOW);
        expect(f.title).toContain("usage limit");
        expect(f.body).toContain("resets at");
        expect(f.body).toContain("1 hour 35 min");
        expect(f.body).toContain("ChatGPT (Codex)");
        expect(f.settingsHelps).toBe(true);
        expect(f.retryable).toBe(false);
    });

    test("usage limit without a reset time still reads well", () => {
        const f = describeAiError(new AiError("limit", "usageLimit", "codex", null), "codex", NOW);
        expect(f.body).not.toContain("resets");
        expect(f.body).toContain("Claude (Claude Code)");
    });

    test("a reset time in the past tells the user to retry", () => {
        const f = describeAiError(new AiError("limit", "usageLimit", "claude", at(-5)), "claude", NOW);
        expect(f.body).toContain("try again now");
    });

    test("no subscription is explained per provider", () => {
        const c = describeAiError(new AiError("Credit balance is too low", "noSubscription", "claude", null), "claude", NOW);
        expect(c.title).toBe("No plan that includes Claude Code");
        expect(c.body).toContain("Claude account");
        const g = describeAiError(new AiError("x", "noSubscription", "codex", null), "codex", NOW);
        expect(g.body).toContain("ChatGPT account");
    });

    test("signed out says exactly what to run", () => {
        expect(describeAiError(new AiError("Not logged in", "notSignedIn", "claude", null), "claude").body).toContain("run `claude`");
        expect(describeAiError(new AiError("x", "notSignedIn", "codex", null), "codex").body).toContain("codex login");
    });

    test("not installed names the install step; unknown errors pass the message through", () => {
        expect(describeAiError(new AiError("not found", "notInstalled", "codex", null), "codex").title).toBe("Codex isn't installed");
        const o = describeAiError(new AiError("connection reset", "other", "claude", null), "claude");
        expect(o.body).toBe("connection reset");
        expect(o.retryable).toBe(true);
        expect(describeAiError(new Error("boom"), "claude").body).toBe("boom");
    });
});

describe("provider status", () => {
    const base = { version: "1.0.0", login: null, signedIn: true, problem: null } as const;

    test("ready only when installed, signed in and on a covered plan", () => {
        expect(isReady({ ...base })).toBe(true);
        expect(isReady({ ...base, version: null })).toBe(false);
        expect(isReady({ ...base, problem: "notSignedIn" })).toBe(false);
        expect(isReady({ ...base, problem: "noSubscription" })).toBe(false);
    });

    test("each problem has its own instruction", () => {
        expect(describeStatus("claude", { ...base, version: null }).text).toContain("Not installed");
        expect(describeStatus("codex", { ...base, problem: "notSignedIn" }).text).toContain("codex login");
        expect(describeStatus("claude", { ...base, problem: "noSubscription" }).text).toContain("no plan");
        expect(describeStatus("claude", { ...base, login: "Signed in with Claude Pro" })).toEqual({ state: "ready", text: "Signed in with Claude Pro" });
    });
});
