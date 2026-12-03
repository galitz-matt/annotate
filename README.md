# Annotate

A desktop reader (macOS, Apple silicon) for PDF, EPUB and TXT files with notes and AI conversations anchored to passages.

- **Open** a file (⌘O, the Open button, or drag it onto the window). Scroll to read.
- **Select text** → a menu appears by the cursor: **Annotate** (write a note) or **Ask AI** (chat about the passage).
- **Annotations panel** lists notes and AI chats in document order; click one to jump to its passage. Clicking highlighted text also opens its annotation.
- **Persistence:** annotations are stored per document, keyed by a hash of the file's contents, so they survive moving/renaming the file. Stored in `~/Library/Application Support/com.matt.annotate/annotations/`. Reading position is remembered too.

## AI

Ask AI runs a command-line tool you already have installed and signed in, so it uses your existing subscription. Pick one in Settings:

- **Claude (Claude Code)**: the [`claude` CLI](https://code.claude.com). Install it and run `claude` once to sign in.
- **ChatGPT (Codex)**: OpenAI's `codex` CLI signed in with your ChatGPT account (`codex login`, then choose Sign in with ChatGPT). If you have the ChatGPT desktop app, Annotate finds the Codex CLI bundled inside it automatically.

Annotate checks for these CLIs when it starts and whenever you return to the window. At least one must be installed, signed in and on a plan that includes it, or documents can't be opened. A setup screen shows each one's state and the exact fix. If the one you chose isn't usable but the other is, Annotate switches to it.

If a question fails, the error says why in plain language: usage limit reached (with when it resets, when the CLI says), no subscription that covers the CLI, not signed in or session expired, or not installed.

Each question is sent with: the highlighted passage and surrounding text, your other notes and AI conversations on the document, and passages elsewhere in the document found by keyword search.

Both CLIs run in an empty temporary directory with plugins, MCP connectors and session saving turned off. Claude can have its tools fully disabled. Codex can't, so it runs in a read-only sandbox and Annotate stops the process and reports an error if Codex ever tries to run a command or tool. Codex returns whole messages rather than streaming word by word.

## Develop

```sh
bun install
scripts/dev.sh start   # dev instance in the background (also: stop | restart | status | logs)
bun test               # unit tests (anchoring, EPUB parsing, search)
bun run tauri build --target aarch64-apple-darwin   # .app + .dmg in src-tauri/target/.../bundle
```

The dev instance hot-reloads frontend edits and rebuilds/relaunches on Rust edits, so you never need to reinstall the dmg between changes. It shares its data folder with the installed app, so your annotations show up in both. Each script is also available as `bun run dev:start`, `dev:stop`, and so on.

Requires macOS 14.2+ (CSS Custom Highlight API in WKWebView), Rust, and bun.
