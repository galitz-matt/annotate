# Annotate

A desktop reader (macOS, Apple silicon) for PDF, EPUB and TXT files with notes and AI conversations anchored to passages.

- **Open** a file (⌘O, the Open button, or drag it onto the window). Scroll to read.
- **Select text** → a menu appears by the cursor: **Annotate** (write a note) or **Ask AI** (chat about the passage).
- **Annotations panel** lists notes and AI chats in document order; click one to jump to its passage. Clicking highlighted text also opens its annotation.
- **Persistence:** annotations are stored per document, keyed by a hash of the file's contents, so they survive moving/renaming the file. Stored in `~/Library/Application Support/com.matt.annotate/annotations/`. Reading position is remembered too.

## AI

Ask AI runs your installed [Claude Code](https://code.claude.com) CLI (`claude -p`), so it uses whichever account you're signed in with there. Install it and run `claude` once to sign in; the app finds it automatically (Settings lets you pick a model alias or a custom path).

Each question is sent with: the highlighted passage and surrounding text, your other notes and AI conversations on the document, and passages elsewhere in the document found by keyword search. The CLI runs with tools, MCP servers, settings and session persistence disabled, in an empty temp directory.

## Develop

```sh
bun install
scripts/dev.sh start   # dev instance in the background (also: stop | restart | status | logs)
bun test               # unit tests (anchoring, EPUB parsing, search)
bun run tauri build --target aarch64-apple-darwin   # .app + .dmg in src-tauri/target/.../bundle
```

The dev instance hot-reloads frontend edits and rebuilds/relaunches on Rust edits, so you never need to reinstall the dmg between changes. It shares its data folder with the installed app, so your annotations show up in both. Each script is also available as `bun run dev:start`, `dev:stop`, and so on.

Requires macOS 14.2+ (CSS Custom Highlight API in WKWebView), Rust, and bun.
