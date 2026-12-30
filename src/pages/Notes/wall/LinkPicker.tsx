import { useMemo, useState } from "react";
import { noteDisplayTitle, type Note } from "../../../core/notes";
import { NOTE_SWATCHES } from "../../../features/notes/noteColors";
import { useTranslation } from "../../../i18n";
import { linkCandidates } from "./linkCandidates";

export function LinkOption({ note, active, onPick }: { note: Note; active?: boolean; onPick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-selected={active}
      role="option"
      // The caret stays in the text.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPick}
      className={`flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground ${active ? "bg-surface-muted" : "hover:bg-surface-muted"}`}
    >
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: NOTE_SWATCHES[note.color] }} />
      <span className="truncate">{noteDisplayTitle(note, 80) || t("notes:untitled")}</span>
    </button>
  );
}

export function LinkPicker({ notes, onPick }: { notes: Note[]; onPick: (note: Note) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const found = useMemo(() => linkCandidates(notes, query), [notes, query]);
  return (
    <div className="flex min-h-0 flex-col p-1.5">
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && found[0]) onPick(found[0]);
        }}
        placeholder={t("notes:wall.search")}
        aria-label={t("notes:wall.search")}
        className="mb-1 h-9 rounded-md border border-border bg-background px-2.5 text-sm text-foreground outline-none placeholder:text-foreground-subtle focus:border-border-strong"
      />
      <div role="listbox" aria-label={t("notes:wall.linkTo")} className="max-h-72 overflow-y-auto">
        {found.map((note) => <LinkOption key={note.id} note={note} onPick={() => onPick(note)} />)}
        {found.length === 0 && <p className="px-2.5 py-2 text-sm text-foreground-subtle">{t("notes:notebook.noMatches")}</p>}
      </div>
    </div>
  );
}
