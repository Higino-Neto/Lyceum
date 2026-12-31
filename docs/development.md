# Development Guide

## Requirements

- Node.js 22 (the version CI uses)
- npm
- Supabase project for authenticated cloud features

## Install

```bash
npm install
```

## Environment

Create `.env` from `.env.example`:

```bash
cp .env.example .env
```

Required values:

```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

## Run

```bash
npm run dev
```

The command brings the converter and page engines, which are not in the
repository, from another worktree or from the release pinned in
`scripts/engines.json`. Without them books open in the older EPUB reader and the
conversion screen offers fewer formats.

It also prepares PDF.js and temporarily installs the `better-sqlite3` binary
matching Electron's ABI. When the development server exits, it restores the
host Node.js binary used by Vitest and other CLI tools. If a previous process was
terminated forcefully, `npm run dev` and the test scripts repair the expected ABI
automatically; `npm run native:node` is also available as a manual recovery command.

Everything that runs from the source keeps its data in its own profile
(`~/.config/lyceum-dev` on Linux), never in the one of the installed Lyceum: a
database changed by code under development may not open in the released version.
`LYCEUM_DEV_USER_DATA=/tmp/x` picks another folder for a throwaway test.

On Linux, `bash scripts/lyceum-dev.sh instalar` adds **Lyceum Dev** to the
application menu, beside the installed app, and the `lyceum-dev` command:

- `lyceum-dev` opens the current code, and builds it only when it changed;
- `lyceum-dev copiar` replaces its library with a copy of the installed one's.

## Build

```bash
npm run build
```

## Tests

```bash
npm run test
npm run test:run
```

Use focused tests for utility and hook behavior. For Electron IPC changes, verify the desktop flow manually because many native paths rely on the real filesystem.

## Lint

```bash
npm run lint
```

## Checks before pushing

```bash
npm run check:quick   # types, lint, architecture, tokens, docs, and the tests of what changed since main
npm run check         # the same, with every test
npm run check:ci      # the same as GitHub on Linux, build included
```

The checks are listed once, in `scripts/check.mjs`. The jobs of
`.github/workflows/quality.yml` run them from there, side by side, and so does the
`pre-push` hook in `.githooks/` (enabled by `npm install`): `check:quick` for a
branch, `check` for `main`. Skip it only in an emergency with
`git push --no-verify`.

`main` only takes commits whose `gate` check passed on GitHub, for everybody.
No pull request is needed: push the commit to a branch, wait for `gate`, then
push the same commit to `main` (`git push origin <branch>:main`).

Test files that leave nothing behind share a process, which makes the suite
several times faster. A file that mocks modules, changes globals, the environment
or the language, or needs a DOM gets its own: `scripts/test-projects.mjs` decides
by reading it. A test that passes alone and fails in the suite probably leaves
something that the rule does not know yet. The Weekly workflow runs the suite
isolated and in random order to find those.

On CI a skipped test fails the run unless its file is listed in
`scripts/vitest-no-silent-skips.mjs`. If the converter or page tests skip, the
engines are missing: `node scripts/ensure-engines.mjs`.

## Common Development Notes

- Renderer code should call native functionality through `window.api`.
- Keep local file writes in Electron, not React components.
- Keep Supabase data access in API helpers.
- Refresh TanStack Query caches after mutating cloud reading data.
- Refresh the local library after filesystem mutations.

## Adding a Library Operation

1. Add or reuse an IPC handler in the area's `electron/handlers/*.handler.ts`
   (a new area gets its own handler file, registered from
   `electron/app/register-ipc.ts`, or `register-data-handlers.ts` when it needs
   the database). Put the behavior in `electron/services/`, not in the handler.
2. Expose the handler in `electron/preload.ts`.
3. Add TypeScript declarations in `electron/electron-env.d.ts`.
4. Call it from the relevant React page or hook.
5. Return `{ success, error }` when the renderer needs user feedback.
