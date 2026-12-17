import { useMemo, useState } from "react";
import { Check, ChevronDown, Search, type LucideIcon } from "lucide-react";
import { categoryLabel, groupCategories } from "../features/reading-log/categories";
import { useTranslation } from "../i18n";
import MobileSheet from "./MobileSheet";

interface MobileCategoryFieldProps {
  id: string;
  icon: LucideIcon;
  title: string;
  /** Shown when nothing is chosen; also the first row, which clears the choice. */
  emptyLabel: string;
  value: string;
  onChange: (id: string) => void;
  categories: Array<{ id: string; name: string }>;
}

/** Category chooser: a full-height sheet with search, grouped by subject. */
export default function MobileCategoryField({ id, icon: Icon, title, emptyLabel, value, onChange, categories }: MobileCategoryFieldProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const groups = useMemo(() => (open ? groupCategories(categories, t, query) : []), [categories, open, query, t]);
  const selected = categories.find((category) => category.id === value);
  const close = () => { setOpen(false); setQuery(""); };
  const row = (optionId: string, label: string) => (
    <button key={optionId || "none"} type="button" aria-pressed={optionId === value} onClick={() => { onChange(optionId); close(); }} className={`flex min-h-12 w-full items-center justify-between rounded-xl px-3 text-left text-[15px] ${optionId === value ? "bg-primary-muted font-semibold text-primary" : "active:bg-surface-muted"}`}>
      {label}
      {optionId === value && <Check size={18} aria-hidden />}
    </button>
  );

  return (
    <>
      <button id={id} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className="mobile-field flex items-center gap-3 text-left">
        <Icon size={18} className="shrink-0 text-foreground-subtle" aria-hidden />
        <span className={`min-w-0 flex-1 truncate ${selected ? "text-foreground" : "text-foreground-subtle"}`}>{selected ? categoryLabel(selected.name, t) : emptyLabel}</span>
        <ChevronDown size={18} className="shrink-0 text-foreground-subtle" aria-hidden />
      </button>
      <MobileSheet open={open} size="full" title={title} onClose={close} closeLabel={t("common:actions.close")}>
        <div className="sticky top-0 z-10 bg-surface pb-3">
          <div className="relative">
            <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-foreground-subtle" aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("reading:categories.search")} aria-label={t("reading:categories.search")} className="mobile-field !pl-11" />
          </div>
        </div>
        {!query && row("", emptyLabel)}
        {query && groups.length === 0 && <p className="py-12 text-center text-sm text-foreground-subtle">{t("reading:categories.none")}</p>}
        {groups.map((group) => (
          <section key={group.id} className="pb-2">
            <h3 className="px-3 pb-1 pt-3 text-xs font-semibold text-foreground-subtle">{group.label}</h3>
            {group.options.map((option) => row(option.id, option.label))}
          </section>
        ))}
      </MobileSheet>
    </>
  );
}
