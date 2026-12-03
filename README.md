# Annotate

A desktop reader (macOS, Apple silicon) for PDF, EPUB and TXT files with notes and AI conversations anchored to passages.

- **Open** a file (⌘O, the Open button, or drag it onto the window). Scroll to read.
- **Select text** → a menu appears by the cursor: **Annotate** (write a note) or **Ask AI** (chat about the passage).
- **Annotations panel** lists notes and AI chats in document order; click one to jump to its passage. Clicking highlighted text also opens its annotation.
- **Persistence:** annotations are stored per document, keyed by a hash of the file's contents, so they survive moving/renaming the file. Stored in `~/Library/Application Support/com.matt.annotate/annotations/`. Reading position is remembered too.

## Using it

- **Panel:** collapse or expand the annotations panel with the ⟩ button, the slim rail at the edge, the toolbar button or **⌘\**. Drag its left edge to resize. Whether it is open, and how wide, is remembered.
- **Find in document:** **⌘F** searches the whole document, shows the match count, highlights every match, and **⌘G** / **⇧⌘G** (or Enter / Shift+Enter) step through them. Esc closes it.
- **Go to page:** the toolbar shows where you are ("Page 14 / 262"). Click it or press **⌘J**, type a number, press Return.
- **Zoom:** **⌘+** / **⌘−**, and **⌘0** to fit a PDF to the window (or reset text size).
- **Annotations:** search them from the panel, delete with an **Undo**, and **Copy as Markdown** to take all notes and AI conversations into another app.
- **Personalise (Settings → Appearance):** light, dark or match-system theme; accent colour; separate highlight colours for notes and AI chats; font, size and line width for EPUB and text files; and normal, dark or sepia PDF pages. Changes preview live.

## AI

Ask AI runs a command-line tool you already have installed and signed in, so it uses your existing subscription. Pick one in Settings:

- **Claude (Claude Code)**: the [`claude` CLI](https://code.claude.com). Install it and run `claude` once to sign in.
- **ChatGPT (Codex)**: OpenAI's `codex` CLI signed in with your ChatGPT account (`codex login`, then choose Sign in with ChatGPT). If you have the ChatGPT desktop app, Annotate finds the Codex CLI bundled inside it automatically.

Annotate checks for these CLIs when it starts and whenever you return to the window. At least one must be installed, signed in and on a plan that includes it, or documents can't be opened. A setup screen shows each one's state and the exact fix. If the one you chose isn't usable but the other is, Annotate switches to it.

If a question fails, the error says why in plain language: usage limit reached (with when it resets, when the CLI says), no subscription that covers the CLI, not signed in or session expired, or not installed.

Each question is sent with: the highlighted passage and surrounding text, your other notes and AI conversations on the document, and passages elsewhere in the document found by keyword search.

Both CLIs run in an empty temporary directory with plugins, MCP connectors and session saving turned off. Claude can have its tools fully disabled. Codex can't, so it runs in a read-only sandbox and Annotate stops the process and reports an error if Codex ever tries to run a command or tool. Codex returns whole messages rather than streaming word by word.

## Install

**Step-by-step page for end users: https://galitz-matt.github.io/annotate/** (served from `docs/`; one-time setup is Settings → Pages → Source: GitHub Actions).

**Download (anyone):** get `Annotate_*_aarch64.dmg` from the [Releases page](https://github.com/galitz-matt/annotate/releases), open it, and drag Annotate to Applications.

Requirements: an Apple silicon Mac on macOS 14.2 or later, plus [Claude Code](https://code.claude.com) or the Codex CLI signed in (see AI below).

**First launch:** until the app is signed with an Apple Developer ID (see "Signing and notarization"), macOS blocks it with a message that it can't be opened or is damaged. Run this once, then open the app normally:

```sh
xattr -dr com.apple.quarantine /Applications/Annotate.app
```

(Alternatively: try to open it, then System Settings → Privacy & Security → Open Anyway.)

**Build from source (after changing the code):** installs your changes straight into Applications, replacing the old copy:

```sh
scripts/install.sh              # or: bun run install-app
scripts/install.sh --dest ~/Applications
```

It needs [bun](https://bun.sh), [Rust](https://rustup.rs) and the Xcode command line tools. A build you make yourself isn't quarantined, so there is no first-launch warning.

## Releasing

CI (`.github/workflows/ci.yml`) type-checks and tests every pull request. To publish a new version, from an up-to-date `main`:

```sh
scripts/release.sh 0.2.0        # or: bun run release 0.2.0
```

It runs the checks, tags `v0.2.0` and pushes the tag. GitHub Actions then builds the app, stamps the version from the tag, and publishes a Release with the `.dmg` attached (about 10 minutes). Nobody needs to edit version numbers by hand.

### Signing and notarization (optional, removes the first-launch warning)

This needs a paid [Apple Developer Program](https://developer.apple.com/programs/) membership. Add these repository secrets (Settings → Secrets and variables → Actions) and the next release is signed and notarized automatically:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64 of your "Developer ID Application" certificate exported as `.p12` (`base64 -i cert.p12`) |
| `APPLE_CERTIFICATE_PASSWORD` | Password you set when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | Your Apple ID email |
| `APPLE_PASSWORD` | An [app-specific password](https://support.apple.com/102654) for that Apple ID |
| `APPLE_TEAM_ID` | Your 10-character team ID |

Without them, releases are ad-hoc signed only (they run, but need the first-launch step above).

## Develop

```sh
bun install
scripts/dev.sh start   # dev instance in the background (also: stop | restart | status | logs)
bun test               # unit tests (anchoring, EPUB parsing, search)
bun run tauri build --target aarch64-apple-darwin   # .app + .dmg in src-tauri/target/.../bundle (see Install for the one-step version)
```

The dev instance hot-reloads frontend edits and rebuilds/relaunches on Rust edits, so you never need to reinstall the dmg between changes. It shares its data folder with the installed app, so your annotations show up in both. Each script is also available as `bun run dev:start`, `dev:stop`, and so on.

Requires macOS 14.2+ (CSS Custom Highlight API in WKWebView), Rust, and bun.
