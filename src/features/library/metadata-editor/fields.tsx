import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ChevronRight, Star, Undo2, X } from "lucide-react";
import { Tip } from "../../../components/ui/Tip";
import { joinPeople, joinTags, splitPeople, splitTags } from "../../../core/library/valueLists";
import { useTranslation } from "../../../i18n";
import CategorySelect from "../../reading-log/CategorySelect";
import type { Field as FieldName } from "./model";
import { useEditorContext } from "./useEditor";

const INPUT = "w-full rounded-sm border bg-input px-3 text-sm text-foreground outline-none transition-colors placeholder:text-input-placeholder focus:border-primary";
const edge = (changed: boolean) => (changed ? "border-primary/60" : "border-border");
const LISTS = { author: { split: splitPeople, join: joinPeople }, subject: { split: splitTags, join: joinTags } };
const MANY_SUGGESTIONS = 30;
const idOf = (field: FieldName) => `metadata-${field}`;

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

function Labelled({ field, span, children }: { field: FieldName; span: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className={`min-w-0 ${span}`}>
      <div className="mb-1 flex h-5 items-center justify-between gap-2">
        <label htmlFor={idOf(field)} className="shrink-0 text-xs text-foreground-subtle">{t(`library:metadata.fields.${field}`)}</label>
        <UndoField field={field} />
      </div>
      {children}
    </div>
  );
}

function Field({ field, span, limit = 2 }: { field: FieldName; span: string; limit?: number }) {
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

/** All the fields. For many books, only what they can have in common. */
export default function Fields() {
  const { t } = useTranslation();
  const all = !useEditorContext().one;
  const [more, setMore] = useState(false);
  return (
    <div className="grid grid-cols-6 content-start gap-3">
      {!all && <Field field="title" span="col-span-6" />}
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
          <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="col-span-6 flex h-7 cursor-pointer items-center gap-1 text-left text-xs text-foreground-muted hover:text-foreground">
            <ChevronRight size={13} className={`transition-transform ${more ? "rotate-90" : ""}`} />
            {t("library:metadata.more")}
          </button>
          {more && (
            <>
              <Field field="translator" span="col-span-2" />
              <Field field="titleSort" span="col-span-2" />
              <Field field="authorSort" span="col-span-2" />
            </>
          )}
        </>
      )}
    </div>
  );
}
