import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Link2, Star, Undo2, Unlink, X } from "lucide-react";
import { Tip } from "../../../components/ui/Tip";
import { joinPeople, joinTags, splitPeople, splitTags } from "../../../core/library/valueLists";
import { useTranslation } from "../../../i18n";
import CategorySelect from "../../reading-log/CategorySelect";
import type { Field as FieldName } from "./model";
import { formatLabels } from "../model/fileLabels";
import { useEditorContext } from "./useEditor";

const INPUT = "w-full rounded-sm border bg-input px-3 text-sm text-foreground outline-none transition-colors placeholder:text-input-placeholder focus:border-primary";
const edge = (changed: boolean) => (changed ? "border-primary/60" : "border-border");
const LISTS = { author: { split: splitPeople, join: joinPeople }, subject: { split: splitTags, join: joinTags } };
const MANY_SUGGESTIONS = 30;
// eslint-disable-next-line react-refresh/only-export-components -- the editor focuses a field by it
export const idOf = (field: FieldName) => `metadata-${field}`;

function Chips({ field, value, placeholder, changed, onChange }: {
  field: "author" | "subject"; value: string; placeholder?: string; changed: boolean; onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const { split, join } = LISTS[field];
  const items = split(value);
  const add = () => {
    if (text.trim()) onChange(join([...items, ...split(text)]));
    setText("");
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // A comma may be part of an author's name.
    if (event.key === "Enter" || (event.key === "," && field === "subject")) {
      event.preventDefault();
      add();
    } else if (event.key === "Backspace" && !text && items.length) onChange(join(items.slice(0, -1)));
  };
  return (
    <div className={`flex min-h-9 flex-wrap items-center gap-1 rounded-sm border bg-input px-1.5 py-1 transition-colors focus-within:border-primary ${edge(changed)}`}>
      {items.map((item) => (
        <span key={item} className="flex min-h-6 max-w-full items-center gap-1 rounded-sm bg-surface-muted pl-2 pr-1 text-xs text-foreground">
          <span className="truncate">{item}</span>
          <button type="button" aria-label={t("library:metadata.removeItem", { name: item })} onClick={() => onChange(join(items.filter((other) => other !== item)))} className="cursor-pointer text-foreground-subtle hover:text-foreground">
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        id={idOf(field)}
        value={text}
        placeholder={items.length ? undefined : placeholder}
        onChange={(event) => setText(event.target.value)}
        onBlur={add}
        onKeyDown={onKeyDown}
        className="h-6 min-w-16 flex-1 bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-input-placeholder"
      />
    </div>
  );
}

/** As tall as its text. */
function LongText({ value, changed, onChange }: { value: string; changed: boolean; onChange: (value: string) => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!area.current) return;
    area.current.style.height = "auto";
    area.current.style.height = `${area.current.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea ref={area} id={idOf("description")} rows={3} value={value} onChange={(event) => onChange(event.target.value)} className={`${INPUT} ${edge(changed)} max-h-72 resize-none py-2 leading-relaxed`} />
  );
}

function Control({ field }: { field: FieldName }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const value = editor.form[field];
  const changed = editor.isChanged(field);
  const onChange = (next: string) => editor.set(field, next);
  const narrow = field === "publishDate" || field === "language" || field === "seriesIndex";
  const placeholder = !editor.mixed(field) ? undefined
    : t(field === "subject" ? "library:metadata.addToAll" : narrow ? "library:metadata.mixedShort" : "library:metadata.mixed");

  if (field === "author" || field === "subject") return <Chips field={field} value={value} placeholder={placeholder} changed={changed} onChange={onChange} />;
  if (field === "description") return <LongText value={value} changed={changed} onChange={onChange} />;
  if (field === "mainSubject") {
    return (
      <CategorySelect
        value={value}
        onChange={onChange}
        categories={editor.subjects.map(({ id }) => ({ id, name: id }))}
        placeholder={placeholder}
        allLabel={t("common:fields.none")}
        ariaLabel={t("library:metadata.fields.mainSubject")}
        remember={false}
        className={changed ? "border-primary/60" : ""}
      />
    );
  }
  return <input id={idOf(field)} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={`${INPUT} ${edge(changed)} h-9`} />;
}

const PILL = "flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm border border-dashed border-border-strong px-2 py-0.5 text-left text-xs text-foreground-muted transition-colors hover:border-primary hover:text-foreground";

/** What was found for the field; one click takes it. */
function Suggestions({ field, limit }: { field: FieldName; limit: number }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const [open, setOpen] = useState(false);
  const options = editor.options[field] ?? [];
  if (options.length === 0) return null;
  const shown = options.slice(0, open ? MANY_SUGGESTIONS : limit);
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {shown.map((option) => (
        <button
          key={option.value}
          type="button"
          // The field keeps the focus, and the text being typed in it.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor.take(field, option)}
          className={PILL}
        >
          <span className={field === "description" ? "line-clamp-2" : "truncate"}>{field === "subject" && "+ "}{option.label ?? option.value}</span>
          {option.count !== undefined && (
            <span className="shrink-0 tabular-nums text-foreground-subtle">{t("library:metadata.inBooks", { count: option.count, total: editor.chosen.length })}</span>
          )}
        </button>
      ))}
      {!open && options.length > limit && (
        <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(true)} aria-label={t("library:metadata.moreSuggestions")} className="cursor-pointer rounded-sm px-1.5 text-xs text-foreground-subtle hover:text-foreground">
          +{Math.min(options.length, MANY_SUGGESTIONS) - limit}
        </button>
      )}
    </div>
  );
}

function UndoField({ field }: { field: FieldName }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  if (!editor.isChanged(field)) return null;
  const old = field === "title" ? editor.original.title : "";
  return (
    <Tip content={t("library:catalog.undo")}>
      <button type="button" aria-label={t("library:catalog.undo")} onClick={() => editor.undo(field)} className="flex min-w-0 cursor-pointer items-center gap-1 text-xs text-foreground-subtle hover:text-foreground">
        {old && <span className="truncate line-through">{old}</span>}
        <Undo2 size={12} className="shrink-0" />
      </button>
    </Tip>
  );
}

/** Of a file: whether it follows the book here. Of the book: the files that do not. */
function BookLink({ field }: { field: FieldName }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const differing = editor.differing(field);
  if (differing.length > 0) {
    const files = editor.books.filter(editor.isFile);
    const labels = formatLabels(files);
    return differing.map((file) => (
      <Tip key={file.fileHash} content={editor.forms[file.fileHash]![field] || t("library:metadata.emptyValue")}>
        <button type="button" onClick={() => editor.select(file.fileHash)} className="flex cursor-pointer items-center gap-1 text-xs text-foreground-muted hover:text-foreground">
          <Unlink size={12} aria-hidden />
          {labels[files.indexOf(file)]}
        </button>
      </Tip>
    ));
  }
  if (!editor.canLink(field)) return null;
  if (!editor.isOwn(field)) {
    return <Tip content={t("library:metadata.followsGeneral")}><span tabIndex={-1} className="text-foreground-subtle"><Link2 size={12} aria-label={t("library:metadata.followsGeneral")} /></span></Tip>;
  }
  const general = editor.generalValue(field);
  return (
    <Tip content={t("library:metadata.backToGeneral")}>
      <button type="button" aria-label={t("library:metadata.backToGeneral")} onClick={() => editor.link(field)} className="flex min-w-0 cursor-pointer items-center gap-1 text-xs text-primary hover:text-primary-hover">
        <Unlink size={12} className="shrink-0" />
        {(field === "title" || field === "author") && <span className="truncate">{general}</span>}
      </button>
    </Tip>
  );
}

function Labelled({ field, span, children }: { field: FieldName; span: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={`min-w-0 ${span}`}>
      <div className="mb-1 flex h-5 items-center justify-between gap-2">
        <label htmlFor={idOf(field)} className="shrink-0 text-xs text-foreground-subtle">{t(`library:metadata.fields.${field}`)}</label>
        <span className="flex min-w-0 items-center gap-2"><UndoField field={field} /><BookLink field={field} /></span>
      </div>
      {children}
    </div>
  );
}

function Field({ field, span, limit = 2 }: { field: FieldName; span: string; limit?: number }) {
  if (!useEditorContext().canEdit(field)) return null;
  return (
    <Labelled field={field} span={span}>
      <Control field={field} />
      <Suggestions field={field} limit={limit} />
    </Labelled>
  );
}

const STARS = [1, 2, 3, 4, 5];
/** Five stars for ten points: each half star is one. The same score again takes it off. */
function Rating({ span }: { span: string }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const value = Number(editor.form.rating) || 0;
  const set = (points: number) => editor.set("rating", points > 0 ? String(Math.min(10, points)) : "");
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const points = Math.min(10, Math.max(1, Math.ceil(((event.clientX - box.left) / box.width) * 10)));
    set(points === value ? 0 : points);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    set(Math.max(0, value + step));
  };
  if (!editor.canEdit("rating")) return null;
  return (
    <Labelled field="rating" span={span}>
      <div className="flex h-9 items-center gap-2">
        <div
          id={idOf("rating")}
          role="slider"
          tabIndex={0}
          aria-label={t("library:metadata.fields.rating")}
          aria-valuemin={0}
          aria-valuemax={10}
          aria-valuenow={value}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
          className="flex cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {STARS.map((star) => {
            const part = Math.min(1, Math.max(0, value / 2 - star + 1));
            return (
              <span key={star} className="relative px-0.5">
                <Star size={18} className="text-border-strong" />
                {part > 0 && (
                  <span className="absolute inset-y-0 left-0.5 overflow-hidden" style={{ width: 18 * part }}>
                    <Star size={18} className="max-w-none fill-primary text-primary" />
                  </span>
                )}
              </span>
            );
          })}
        </div>
        <span className="text-xs tabular-nums text-foreground-subtle">{value > 0 ? `${value}/10` : editor.mixed("rating") ? t("library:metadata.mixed") : ""}</span>
      </div>
    </Labelled>
  );
}

/** All the fields. For many books, only what they can have in common. `action` goes beside the title. */
export default function Fields({ action }: { action: ReactNode }) {
  const all = !useEditorContext().one;
  return (
    <div className="grid grid-cols-6 content-start gap-3">
      {!all && <TitleField action={action} />}
      <Field field="author" span={all ? "col-span-6" : "col-span-3"} limit={all ? 4 : 2} />
      {!all && <Field field="subtitle" span="col-span-3" />}
      <Field field="series" span="col-span-2" />
      <Field field="seriesIndex" span="col-span-1" />
      <Rating span="col-span-3" />
      <Field field="mainSubject" span="col-span-2" />
      <Field field="subject" span="col-span-4" limit={6} />
      <Field field="publisher" span={all ? "col-span-3" : "col-span-2"} />
      <Field field="publishDate" span="col-span-1" />
      <Field field="language" span={all ? "col-span-2" : "col-span-1"} />
      {!all && (
        <>
          <Field field="isbn" span="col-span-2" />
          <Field field="description" span="col-span-6" limit={1} />
        </>
      )}
    </div>
  );
}

/** The name of the book, larger than all the rest. `action` goes beside it. */
export function TitleField({ action }: { action: ReactNode }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  return (
    <div className="col-span-6 min-w-0">
      <div className="flex items-center gap-2">
        <input
          id={idOf("title")}
          value={editor.form.title}
          readOnly={!editor.canEdit("title")}
          aria-label={t("library:metadata.fields.title")}
          placeholder={t("library:metadata.fields.title")}
          onChange={(event) => editor.set("title", event.target.value)}
          className={`${INPUT} ${edge(editor.isChanged("title"))} h-11 min-w-0 flex-1 text-lg font-semibold`}
        />
        {action}
      </div>
      <div className="flex items-start justify-between gap-2">
        {editor.canEdit("title") && <Suggestions field="title" limit={2} />}
        <span className="ml-auto mt-1.5 flex min-w-0 items-center gap-2 empty:hidden"><UndoField field="title" /><BookLink field="title" /></span>
      </div>
    </div>
  );
}

/** Of files being joined: what tells which book it is. */
export function MainFields({ action }: { action: ReactNode }) {
  return (
    <div className="grid grid-cols-6 content-start gap-x-3 gap-y-4">
      <TitleField action={action} />
      <Field field="author" span="col-span-3" />
      <Field field="series" span="col-span-2" />
      <Field field="seriesIndex" span="col-span-1" />
    </div>
  );
}

/** Of files being joined: what MainFields leaves out. */
export function OtherFields() {
  return (
    <div className="grid grid-cols-6 content-start gap-3">
      <Field field="subtitle" span="col-span-3" />
      <Rating span="col-span-3" />
      <Field field="mainSubject" span="col-span-2" />
      <Field field="subject" span="col-span-4" limit={6} />
      <Field field="publisher" span="col-span-2" />
      <Field field="publishDate" span="col-span-1" />
      <Field field="language" span="col-span-1" />
      <Field field="isbn" span="col-span-2" />
      <Field field="description" span="col-span-6" limit={1} />
    </div>
  );
}

/** What few books need: who translated it, and how it is put in order. */
export function RareFields() {
  return (
    <div className="grid grid-cols-6 gap-3">
      <Field field="translator" span="col-span-2" />
      <Field field="titleSort" span="col-span-2" />
      <Field field="authorSort" span="col-span-2" />
    </div>
  );
}
