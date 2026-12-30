# Library and Reader

## Library

The Library page manages local PDF and EPUB documents.

Main files:

- `src/pages/Library/Library.tsx`: composes the page; holds view/filter state
  and wires hooks to components. Keep logic out of it: add a hook or component.
- `src/pages/Library/hooks/`:
  - `useLibraryLayout`: sidebar/detail/preview widths, drawer breakpoints, resize.
  - `useLibrarySelection`: multi-selection of concrete files (Ctrl/Shift ranges).
  - `useBookActions`: move, merge, separate, remove, status, thumbnails, and
    keeping the detail panel in step.
  - `useBookOpening`: opening books in the reader, preview or learning edition.
  - `useBookDrag`: dragging books onto folders/books and out as real files.
  - `useLibraryClipboard`: Ctrl+C/X/V on the selection.
  - `useLibraryOverview`: folder counts, "continue reading", `refreshLibraryState`.
- `src/pages/Library/components/`: `LibraryToolbar` (header), `SelectionToolbar`,
  `LibrarySidebar`, `LibraryDetailPane`, `RecentBooksSection`, `BookGrid/`,
  `FolderTree.tsx`, and `dialogs/` (create/rename/delete folder, bulk delete,
  merge, sync to library; all built on `src/components/ui/Dialog.tsx`).
- `src/pages/Library/useBooks.ts`: paged book query.
- `electron/handlers/books.handler.ts`, `electron/handlers/library.handler.ts`.

## Synced and Unsynced Documents

Synced documents live inside the managed library folder:

```text
<electron userData>/library
```

Unsynced documents are known to Lyceum but still live elsewhere on disk. They can be moved or copied into a selected library folder.

Expected behavior:

- Move: the original file is moved into the selected library folder.
- Copy: the file is copied into the selected library folder and the Lyceum record points at the managed copy.
- Drag and drop to a folder: unsynced files are moved into that folder and marked as synced.

## Folders

Folders are real directories under the managed library path. Folder operations are handled by Electron to avoid unsafe renderer filesystem access.

Folder actions:

- Create folder
- Rename folder
- Delete folder
- Move folder
- Drop books into folder
- Import books directly into folder

## Book Formats

Every file belongs to a book (`documents.libraryBookId` → `library_books`), even
when it is the only one. Grouping happens only in the database: files are never
moved, renamed or written by it, and folder names have no special meaning.

- `library_books` has the general values. Each row of `documents` has a copy of
  them, so queries read one table. A field listed in `detachedFields` is the
  file's own; `originalMetadata` is what it said before it was grouped, and what
  it gets back when it leaves.
- `library_book_logs` lists the books of the reading log that count for a book:
  there may be several, and screens sum them. Readings are never moved.
- `library_departed_files` remembers files that vanished, to put them back in
  their book; `library_distinct_files`, pairs that are not the same book.
- All of it goes through `sqlite-library-book-repository.ts`: joining,
  separating, editing, covers and undo. Nothing else writes the shared fields.
- `documents.bookId` is from before schema 7 and is no longer read.
- The card shows one chip per file. Clicking a chip selects only that file.
- Selection always holds concrete files (`useLibrarySelection`):
  clicking a card selects all of its files, and every bulk action, Ctrl+C/X/V
  and drag reads the same file list, so no action treats grouped books
  differently.
- Join: select two or more files, drop a book onto another, or use the Duplicate
  Finder (`book:join`). A group is joined whole or not at all.
- Separate one or more files: `book:separate`. `book:undo-join` takes back either.
- Metadata changes say where they go: the whole book, or one file (`scope`).
- Converting a library book attaches the output to the source book
  (`attachConversionOutput` in `electron/services/conversion-service.ts`).
- Reading status and score belong to the whole book.

Main files: `src/pages/Library/components/BookGrid/FormatChips.tsx`,
`BookGrid/bookFiles.ts`, `src/features/library/model/libraryView.ts`
(`buildDisplayBooks`), `src/core/library/library-books.ts`.

## List View

The list view is a table whose columns are configurable from the header's
Columns menu (show/hide, reorder, reset); widths are resized by dragging the
header edge. The choice is stored per device in `lyceum_library_listColumns`.
Clicking a sortable header switches the library sort (shared with the sort
dropdown); author, series, rating, format and date-added sorts run in SQL
(`electron/infrastructure/sqlite-document-query.ts`) and again client-side
(`sortBooksForLibraryView`).

- Column model: `src/features/library/model/listColumns.ts`
- UI: `src/pages/Library/components/BookGrid/BookListHeader.tsx`, `BookListItem.tsx`

## Duplicate Finder

The copy-check button in the library toolbar opens
`DuplicateFinderDialog`. Files are exact-deduplicated by SHA-256 already, so
it looks for the same book under different files
(`src/features/library/model/duplicates.ts`). Groups with the same full title and
author, or the same file name in the same folder, are certain and come chosen. The
others say what to check: no author, different titles or another ISBN. Other
volumes and authors are kept apart. All chosen groups are joined together, with
one undo. A dismissed group is not suggested again.

The dialog and the metadata editor share their state (`useEditor`), fields and
covers; `src/features/library/join/JoinWorkspace.tsx` is the screen.

## Reader

The reader renders PDF and EPUB. Every other library format is opened through
a cached copy built by `electron/services/reader-format-service.ts`:

- MOBI, AZW, AZW3, PRC, DOCX, FB2, TXT, HTML, CBZ and CBR are converted to EPUB
  with the Lyceum pipeline (the same importers the Conversion screen uses) and
  cached in `<userData>/reader-cache/<hash>-v<N>.epub` (most recent 40 kept).
- AZW4 (Print Replica) opens the PDF embedded in the book.
- KFX and DRM-protected books are refused with a translated message.
- CBR needs a system RAR extractor (7-Zip, unrar, unar or bsdtar); CBR files
  that are really ZIPs open without one.

The tab keeps the original file's hash and path, so progress and library
records stay attached to the real book. Bump `READER_CACHE_VERSION` when the
importers change enough that cached copies should be rebuilt.

Main files:

- `src/pages/ReadingPage/ReadingPage.tsx`
- `src/contexts/TabContext.tsx`
- `src/components/tabs/TabBar.tsx`
- `src/components/tabs/TabItem.tsx`
- `src/pages/ReadingPage/components/pdf-reader/`
- `src/pages/ReadingPage/components/epub-reader/`

## Reader State

Reader state is stored locally by file hash. The state includes the current page, zoom, scroll, and annotation payload.

When a tab is restored, the renderer asks Electron to reopen the document by hash. If the file moved, Electron attempts to locate the current file path and returns the recovered path.

## Reader Tabs

Tabs are persisted in localStorage under the Lyceum namespace. They support:

- Open PDF
- Open EPUB
- Close tab
- Reorder tabs
- Detach tab into a new window
- Restore tabs on restart

Tabs should shrink as more documents are opened, similar to a browser, before any overflow behavior is needed.

