import { useRef, useState } from "react";
import toast from "react-hot-toast";
import type { Note, NoteSourceInput } from "../../../../core/notes";
import { useTranslation } from "../../../../i18n";
import { useNoteActions } from "../../useNotes";

/** Which field the writer was in when the note came to exist (the editor keeps the caret there). */
export type DraftField = "title" | "body";

interface QuickDraftProps {
  /** Where the new note belongs (the book being read), if anywhere. */
  source: NoteSourceInput | null;
  /** Called once the note exists, so the editor can take over. */
  onCreated: (note: Note, field: DraftField) => void;
  /** One-line version for the top of a narrow list. */
  compact?: boolean;
}

/**
 * A blank page that turns into a note on the first keystroke, in the title or
 * in the text: no "New note" click, no dialog. Whatever is typed while the
 * note is being created is kept and saved before the editor opens.
 */
export function QuickDraft({ source, onCreated, compact = false }: QuickDraftProps) {
  const { t } = useTranslation();
  const actions = useNoteActions();
  const [draft, setDraft] = useState({ title: "", body: "" });
  const latest = useRef({ title: "", body: "" });
  const creating = useRef(false);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const begin = async (field: DraftField) => {
    if (creating.current) return;
    creating.current = true;
    const first = { ...latest.current };
    try {
      let note = await actions.create({ source, body: first.body, ...(first.title ? { title: first.title } : {}) });
      const now = latest.current;
      if (now.title !== first.title || now.body !== first.body) note = await actions.update(note.id, { title: now.title, body: now.body });
      setDraft({ title: "", body: "" });
      latest.current = { title: "", body: "" };
      onCreated(note, field);
    } catch {
      toast.error(t("notes:errors.save"));
    } finally {
      creating.current = false;
    }
  };

  const change = (field: DraftField, value: string) => {
    const next = { ...latest.current, [field]: value };
    latest.current = next;
    setDraft(next);
    if (value.trim() && !creating.current) void begin(field);
  };

  if (compact) {
    return (
      <div className="mb-1 px-1">
        <input
          value={draft.body}
          onChange={(event) => change("body", event.target.value)}
          placeholder={t("notes:editor.quickPlaceholder")}
          aria-label={t("notes:notebook.newNote")}
          className="h-9 w-full rounded-md bg-surface-muted/60 px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground-subtle focus:bg-surface-muted"
        />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[680px] flex-col px-6 pb-10 pt-14 sm:px-10">
        <input
          ref={titleRef}
          value={draft.title}
          onChange={(event) => change("title", event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "ArrowDown") {
              event.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          placeholder={t("notes:editor.titlePlaceholder")}
          aria-label={t("notes:editor.titleLabel")}
          className="w-full bg-transparent text-[26px] font-semibold leading-tight tracking-tight text-foreground outline-none placeholder:text-foreground-subtle/60"
        />
        <textarea
          ref={bodyRef}
          autoFocus
          value={draft.body}
          onChange={(event) => change("body", event.target.value)}
          onKeyDown={(event) => {
            const element = event.currentTarget;
            if (event.key === "ArrowUp" && !element.value.slice(0, element.selectionStart).includes("\n")) {
              event.preventDefault();
              titleRef.current?.focus();
            }
          }}
          placeholder={t("notes:editor.bodyPlaceholder")}
          aria-label={t("notes:editor.bodyLabel")}
          className="mt-5 block min-h-[40vh] w-full flex-1 resize-none bg-transparent text-base leading-7 text-foreground outline-none placeholder:text-foreground-subtle/70"
        />
      </div>
    </div>
  );
}
