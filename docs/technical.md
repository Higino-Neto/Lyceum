# Technical Documentation

This documentation explains Lyceum from end to end: product behavior, architecture, local data, cloud sync, development, testing, and releases.

## Contents

- [Architecture](architecture.md)
- [Library and Reader](library-reader.md)
- [Semantic Design Tokens](design-tokens.md)
- [PDF Reader Architecture](pdf-reader-architecture.md)
- [Data and Sync](data-and-sync.md)
- [Command Line](cli.md)
- [Development Guide](development.md)
- [Release Guide](release.md)
- [Android Releases](mobile-release.md)

## Product Overview

Lyceum is an Electron desktop app for people who read long-form material and want a durable record of that work. It is organized around four main areas:

- Dashboard: the reading log, statistics, charts, and ranking.
- Library: local management of books in every supported format.
- Notes: notes linked to books and to each other.
- Reader: tabbed embedded reading with persistent document state.

## Core Workflows

1. A user signs in with Supabase Auth.
2. The user imports, opens, or discovers local books.
3. Documents are stored in local SQLite with metadata, thumbnails, reader state, and sync status.
4. The reader opens documents in tabs and restores state when possible.
5. Reading sessions can be registered and synchronized to Supabase.
6. Dashboard and ranking views aggregate reading entries.

## Repository Map

```text
electron/      Native desktop services, IPC, SQLite, file watcher, backup, packaging entry
src/           React renderer application
public/        Static assets and screenshots
docs/          GitHub Pages documentation
scripts/       Project scripts
.github/       Release and docs workflows
```

## Local Desktop Responsibilities

Electron owns the things the browser cannot do safely:

- Open native file dialogs.
- Watch the managed library folder.
- Read and move local files.
- Generate thumbnails.
- Persist local state in SQLite.
- Handle app windows, file associations, and updates.

The React renderer owns user interaction and calls Electron through `window.api`, exposed by the preload script.

## Command Line and Headless Core

The conversion and metadata engine under `src/lib/lyceum` runs on plain Node.js; nothing there imports Electron (enforced by `scripts/check-architecture.mjs`). The `lyceum` command line (`src/cli`, guide in [cli.md](cli.md)) and the desktop app share this engine.

- **Entry point.** `src/lib/lyceum/headless/convertFile.ts` is the file-to-file conversion used by the CLI. It routes DOCX to PDF through the Word layout engine, prints reflowable books to PDF through Chromium, and sends every other direction through the `.lyceum` pipeline. It writes metadata overrides into the finished file and renames the output into place atomically.
- **PDF printing port.** `src/lib/lyceum/render/ports.ts` defines `HtmlToPdfRenderer`, and `printBook.ts` holds the print settings and the DOCX header/footer pass that both callers use. There are three implementations:
  - `electron/infrastructure/electron-pdf-renderer.ts`: a hidden window in the running app, used by the desktop conversions.
  - `render/electronSubprocessRenderer.ts`: starts the app's Electron with `--lyceum-print-host=<job.json>` and headless Ozone. `electron/main.ts` hands that switch to `electron/app/print-host.ts` before any desktop start-up (no window, no single-instance lock, offline session).
  - `render/cdpRenderer.ts`: a system Chrome/Chromium in headless mode, driven over the DevTools pipe.
- **Engine choice.** `render/selectRenderer.ts` resolves which implementation to use, from explicit paths, the running Electron, a development Electron or a system browser, and reports everything it tried when none is found.
- **Command definitions.** The CLI declares its commands once (`src/cli/program.ts`). The parser, help, bash/zsh/fish completion and man pages are all generated from those declarations. Every engine option has a flag. The `CONVERSION_FLAGS` table is typed against `LyceumConversionOptions`, so a new engine option without a flag fails the typecheck.
- **Build and packaging.** `npm run build:cli` (part of `npm run build`) bundles the CLI into `dist-cli/` with Vite (`vite.cli.config.ts`), then generates the man pages and completions. Native and large packages (jsdom, adm-zip, pdfjs-dist, sharp, @napi-rs/canvas) stay external and load from `node_modules`. The CLI never loads better-sqlite3, so it runs on both system Node and Electron-as-Node without an ABI rebuild.
- **Packaged app.** electron-builder ships `dist-cli` inside `app.asar` and the launcher, man pages and completions under `resources/cli`. The deb/rpm scripts point `/usr/bin/lyceum` at that launcher. The CLI relies on Electron's `RunAsNode` fuse staying enabled.

## Cloud Responsibilities

Supabase owns authenticated, cross-device data:

- Profiles
- Reading entries
- Categories
- Book records
- Reading stats and ranking data

Local library documents can exist without cloud sync. Reading statistics require a signed-in user and configured Supabase environment variables.

## Publishing Documentation

The repository includes `.github/workflows/docs.yml`, which publishes this `docs/` directory to GitHub Pages. In GitHub:

1. Open repository Settings.
2. Go to Pages.
3. Set Source to GitHub Actions.
4. Push documentation changes to `main`.
