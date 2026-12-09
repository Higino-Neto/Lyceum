# Command Line (`lyceum`)

`lyceum` converts ebooks and documents and reads or edits the metadata embedded in book files, using the same engine and defaults as the desktop app. A conversion run from the command line gives the same output as the conversion dialog with the same options.

```text
lyceum convert INPUT OUTPUT [options]
lyceum meta FILE [options]
lyceum completion bash|zsh|fish
lyceum manpage [COMMAND] [--output-dir DIR]
lyceum help [COMMAND]  |  lyceum --version
```

Every command accepts `--help`, `--json` (machine-readable result on stdout, errors included) and `--quiet`.

## Installing

| Install | How the CLI runs |
| --- | --- |
| Linux `.deb` / `.rpm` | `/usr/bin/lyceum` is a launcher. `lyceum convert ...`, `lyceum meta ...` and the other subcommands run on the Electron shipped with the app in Node mode (`ELECTRON_RUN_AS_NODE=1`), so no separate Node.js is needed. Anything else (`lyceum`, `lyceum book.epub`, `lyceum://` links) starts the desktop app as before. Man pages and bash/zsh/fish completions are installed as well. |
| From a checkout (any OS) | `npm ci && npm run build:cli`, then `npm link` (or `node dist-cli/lyceum.js ...`). Runs on the system Node.js 20 or newer. |
| Other packages (AppImage, Windows, macOS) | Run the bundled entry with the app's executable: `ELECTRON_RUN_AS_NODE=1 <Lyceum executable> <resources>/app.asar/dist-cli/lyceum.js ...`, or use a checkout. |

Set `LYCEUM_CLI=1` to force CLI mode in the Linux launcher.

## `lyceum convert`

```sh
lyceum convert book.epub book.azw3 --kindle-profile modern-kindle
lyceum convert notes.docx notes.pdf
lyceum convert book.epub book.pdf --pdf-page-size A5 --pdf-font-size 12 --pdf-include-toc
lyceum convert in.epub out.epub --title "New title" --series Saga --series-index 2 --cover cover.jpg
lyceum convert scan.pdf scan.epub --epub-layout fixed-layout --json
```

- **Formats** come from the file extensions; override them with `--from` / `--to`. Input: EPUB, PDF, DOCX, HTML, TXT, FB2 (also zipped), CBZ, CBR, MOBI, AZW, AZW3, PRC. Output: EPUB, PDF, AZW3, KFX, HTML, TXT and `.lyceum`. `--list-formats` prints both lists.
- **Options.** Every engine option has a flag. `lyceum convert --list-options --from epub --to pdf` lists only the options that matter for that direction, with their defaults. Options the engine does not act on yet would be marked there; at present there are none. TXT input is analysed automatically (paragraph layout, Markdown or Textile, encoding); `--txt-paragraphs` and `--txt-formatting` override the analysis. EPUB output splits chapters larger than `--flow-size` KB (default 260, 0 never splits); a single-file HTML book is split at its chapter headings on import, with a nested table of contents.
- **Profiles.** `--profile ereader|light|compatible` are the presets of the conversion dialog.
- **Recipes.** `--save-recipe FILE` writes the effective options as JSON. `--recipe FILE` loads them back; flags on the command line win over the recipe.
- **Metadata.** Metadata embedded in the input is carried over. The flags `--title`, `--authors`, `--author-sort`, `--title-sort`, `--comments`, `--publisher`, `--pubdate`, `--language`, `--tags`, `--series`, `--series-index`, `--rating` (0–5), `--isbn`, `--asin`, `--identifier TYPE:VALUE` and `--cover IMAGE` replace single fields, and they are written into the finished file as well.
- **Output safety.** Output is written next to the target under a temporary name and renamed when complete, so a failed or interrupted run never leaves a half-written file. `--no-clobber` refuses to overwrite an existing file.
- **Progress** goes to stderr: one updating line on a terminal, one line per step when stderr is redirected.

### PDF output engines

Reflowable books (EPUB, MOBI/AZW3, FB2, HTML, TXT) and Word documents become PDF by printing the laid-out HTML with Chromium. The CLI picks the engine automatically, in this order:

1. `--electron-path` / `LYCEUM_ELECTRON_PATH`.
2. `--chrome-path` / `LYCEUM_CHROME_PATH` / `CHROME_PATH`.
3. The Electron the CLI is running on (the installed app).
4. Electron from `node_modules` in a development checkout. This needs `npm run build` so that `dist-electron/main.js` exists.
5. A system Chrome, Chromium, Edge or Brave.

Force one engine with `--pdf-engine electron|chromium`. When none is available the command exits with code 5 and lists where it looked.

- **No display needed.** The Electron engine starts a hidden, offscreen print process with the headless Ozone platform. The Chromium engine runs `--headless` over the DevTools pipe; there is no puppeteer dependency.
- **Network.** Pages are rendered offline: remote http(s) requests are blocked. Pass `--allow-network` to permit them.
- **Sandbox.** Set `LYCEUM_ELECTRON_NO_SANDBOX=1` on systems where Chromium's sandbox cannot start.

## `lyceum meta`

```sh
lyceum meta book.epub                       # show
lyceum meta book.epub --json                # fields, writable fields, cover presence
lyceum meta book.azw3 --title "Dom Casmurro" --authors "Machado de Assis" --tags romance,classic
lyceum meta book.epub --series Foundation --series-index 2 --rating 4 --identifier google:abc123
lyceum meta book.epub --publisher ""        # an empty value clears a field
lyceum meta book.epub --get-cover cover.jpg --to-opf book.opf
lyceum meta book.pdf --from-opf book.opf    # other flags win over the OPF
```

| Format | Read | Write | Cover read / write |
| --- | --- | --- | --- |
| EPUB 2/3 | all fields | all fields, series, rating, sort keys, extra identifiers | yes / yes |
| PDF | Info dictionary + XMP | all fields except extra identifiers (XMP holds what Info has no slot for) | first page rendered / no |
| AZW3, MOBI, AZW, PRC | EXTH (KF8 header in joint files; cp1252 and UTF-8) | title, authors, comments, publisher, date, language, tags, ISBN, ASIN | yes / yes |
| FB2 (also `.fb2.zip`) | title-info, publish-info | title, authors, comments, publisher, date, language, tags, series, ISBN | yes / yes |
| DOCX | core properties | title, authors, comments, language, tags (Keywords) | first image / no |
| CBZ | ComicInfo.xml | title, authors, comments, publisher, date, language, tags, series, ISBN | first image / no |
| KFX | yes | via the optional kfxlib bridge (`LYCEUM_KFXLIB_PATH`) | yes / via bridge |

Fields that a format cannot store are reported as warnings and skipped. An unsupported format, or writing to a read-only one, exits with code 4.

- **`--to-opf FILE`** writes an OPF 2.0 package document (use `-` for stdout) and saves the cover next to it.
- **`--from-opf FILE`** applies the metadata and cover from an OPF file. The package UUID is ignored.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | The operation failed (conversion error, corrupt or unparseable file) |
| 2 | Invalid command line (unknown command/option, missing argument, invalid value) |
| 3 | An input file does not exist or cannot be read |
| 4 | Format or operation not supported |
| 5 | A required external component is missing (no PDF engine, RAR extractor, kfxlib) |
| 6 | The output cannot be written |
| 130 | Interrupted (SIGINT/SIGTERM) |

With `--json`, a failure prints `{"ok": false, "error": {"exitCode", "code", "message", "details"}}` on stdout.

## Environment

| Variable | Effect |
| --- | --- |
| `LYCEUM_ELECTRON_PATH` | Lyceum/Electron executable for PDF printing |
| `LYCEUM_CHROME_PATH`, `CHROME_PATH` | Chrome/Chromium executable for PDF printing |
| `LYCEUM_ELECTRON_NO_SANDBOX=1` | Start the Electron print process with `--no-sandbox` |
| `LYCEUM_KFXLIB_PATH`, `LYCEUM_PYTHON` | Optional kfxlib checkout and Python for KFX output and KFX metadata |
| `LYCEUM_DEBUG=1` | Stack traces and engine diagnostics on stderr |
| `SOURCE_DATE_EPOCH` | Date stamped into generated man pages |
