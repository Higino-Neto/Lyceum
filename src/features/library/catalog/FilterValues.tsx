import { useState, type ReactNode } from "react";
import {
  ArrowDownUp, BookOpenCheck, CalendarRange, Combine, FileType, Languages, LibraryBig, Pencil, Search, Shapes, Tag, Trash2, UserRound,
  type LucideIcon,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import MoreMenu from "../../../components/ui/MoreMenu";
import { Tip } from "../../../components/ui/Tip";
import { FACETS, toggleFacet, type BookFacets, type Facet } from "../../../core/library/catalog";
import type { OverviewCount } from "../../../core/library/overview";
import { LIBRARY_STATUS_FILTER_VALUES, READING_STATUS_LABEL_KEYS } from "../../../lib/readingStatus";
import type { LibraryFileTypeFilter, ReadingStatus } from "../../../types/LibraryTypes";
import { FILE_TYPE_LABELS, FILE_TYPES, SORT_LABELS, SORT_MENU, type SortOption } from "../model/filterOptions";
import { normalizeText } from "../model/search";
import { useTranslation } from "../../../i18n";
import type { NameRequest } from "./NameDialog";
import { useFacetLabels, type Catalog } from "./useCatalog";

export interface LibraryFiltersProps {
  sort: SortOption;
  onSortChange: (value: SortOption) => void;
  fileType: LibraryFileTypeFilter[];
  onFileTypeChange: (value: LibraryFileTypeFilter[]) => void;
  /** Left out where the books are not in the catalog (USB, pickers). */
  facets?: { catalog: Catalog; value: BookFacets; onChange: (value: BookFacets) => void; onAskName: (request: NameRequest) => void };
  /** Reading statuses on screen; left out where there are none. */
  statuses?: { value: ReadingStatus[]; onChange: (value: ReadingStatus[]) => void };
  /** What the place on screen has, to offer only that. */
  counts?: { statuses: OverviewCount[]; formats: OverviewCount[] };
}

export type FilterSection = "status" | "format" | Facet | "sort";

// eslint-disable-next-line react-refresh/only-export-components -- shared with LibraryFilters
export const FILTER_ICONS: Record<FilterSection, LucideIcon> = {
  status: BookOpenCheck, format: FileType, mainSubject: Shapes, tag: Tag, author: UserRound,
  series: LibraryBig, language: Languages, decade: CalendarRange, sort: ArrowDownUp,
};

const toggled = <T,>(list: readonly T[], item: T) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);
const SHOWN_VALUES = 200;

/** Names, what is chosen and what can be chosen in each kind of filter. */
// eslint-disable-next-line react-refresh/only-export-components -- shared with LibraryFilters
export function useFilterSections(props: LibraryFiltersProps) {
  const { t } = useTranslation();
  const labels = useFacetLabels();
  const { sort, fileType, onFileTypeChange, facets, statuses } = props;
  const known = facets?.catalog.facets;
  const sections: FilterSection[] = [
    ...(statuses ? ["status" as const] : []), "format",
    ...(facets ? FACETS.filter((facet) => (known?.[facet].length ?? 0) > 0 || (facets.value[facet]?.length ?? 0) > 0) : []),
    "sort",
  ];
  const nameOf = (section: FilterSection) => (
    section === "sort" ? t("library:filters.sortTitle") : section === "format" ? t("library:filters.formatTitle")
      : section === "status" ? t("library:list.columns.status") : labels.facet(section));
  /** How many values it filters by; none is the same as all. */
  const countIn = (section: FilterSection): number => (
    section === "sort" ? 0 : section === "format" ? fileType.filter((type) => type !== "all").length
      : section === "status" ? statuses?.value.length ?? 0 : facets?.value[section]?.length ?? 0);
  const clear = (section: FilterSection) => {
    if (section === "format") onFileTypeChange([]);
    else if (section === "status") statuses?.onChange([]);
    else if (section !== "sort" && facets) {
      const { [section]: _, ...rest } = facets.value;
      facets.onChange(rest);
    }
  };
  return { sections, nameOf, countIn, clear, sortLabel: t(SORT_LABELS[sort]) };
}

const ROW = "flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground";
const BOX = "h-3.5 w-3.5 shrink-0 accent-primary";
/** From here on a list is long enough to be searched. */
const MANY_VALUES = 9;

interface Value { value: string; label: string; count?: number; chosen: boolean; onPick: () => void; extra?: ReactNode }

/** Every filter opens the same list: its name, a search when it is long, and the values to tick. */
function ValueList({ section, name, radio = false, values, before, onClear }: {
  section: FilterSection; name: string; radio?: boolean; values: Value[]; before?: ReactNode; onClear?: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const wanted = normalizeText(query).trim();
  // The ticked ones first, as they were when the list opened.
  const [first] = useState(() => new Set(radio ? [] : values.filter((entry) => entry.chosen).map((entry) => entry.value)));
  const long = !radio && values.length >= MANY_VALUES;
  const shown = values
    .filter((entry) => !wanted || normalizeText(entry.label).includes(wanted))
    .sort((a, b) => (long ? Number(first.has(b.value)) - Number(first.has(a.value)) : 0));
  const Icon = FILTER_ICONS[section];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-xs">
        {long ? <Search size={13} className="shrink-0 text-foreground-subtle" aria-hidden /> : <Icon size={13} className="shrink-0 text-foreground-subtle" aria-hidden />}
        {long ? (
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={name}
            placeholder={name}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-input-placeholder [--focus-ring:transparent]"
          />
        ) : <span className="min-w-0 flex-1 truncate text-foreground-muted">{name}</span>}
        {onClear && <button type="button" onClick={onClear} className="shrink-0 cursor-pointer rounded-sm px-1 text-foreground-subtle hover:text-foreground">{t("library:catalog.clear")}</button>}
      </div>
      <div role={radio ? "radiogroup" : "group"} aria-label={name} className="min-h-0 flex-1 overflow-y-auto py-1">
        {!wanted && before}
        {shown.slice(0, SHOWN_VALUES).map((entry) => (
          <div key={entry.value} className="group flex items-center hover:bg-surface-muted">
            <label className={ROW}>
              <input type={radio ? "radio" : "checkbox"} checked={entry.chosen} onChange={entry.onPick} className={BOX} />
              <span className="flex-1 truncate">{entry.label}</span>
              <span className="tabular-nums text-foreground-subtle">{entry.count ?? ""}</span>
            </label>
            {entry.extra}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The values of one filter, to tick. */
export default function FilterValues({ section, onPicked, ...props }: LibraryFiltersProps & { section: FilterSection; onPicked?: () => void }) {
  const { t } = useTranslation();
  const { nameOf, countIn, clear } = useFilterSections(props);
  const { sort, onSortChange, fileType, onFileTypeChange, statuses, counts, facets } = props;
  const countOf = (list: OverviewCount[] | undefined, value: string) => list?.find((entry) => entry.value === value)?.count;
  const shared = { section, name: nameOf(section), onClear: countIn(section) > 0 ? () => clear(section) : undefined };

  if (section === "sort") {
    return (
      <ValueList {...shared} radio values={(SORT_MENU.includes(sort) ? SORT_MENU : [sort, ...SORT_MENU]).map((option) => ({
        value: option, label: t(SORT_LABELS[option]), chosen: option === sort, onPick: () => { onSortChange(option); onPicked?.(); },
      }))} />
    );
  }
  if (section === "status") {
    return statuses ? (
      <ValueList {...shared} values={LIBRARY_STATUS_FILTER_VALUES.map((status) => ({
        value: status, label: t(READING_STATUS_LABEL_KEYS[status]), count: countOf(counts?.statuses, status),
        chosen: statuses.value.includes(status), onPick: () => statuses.onChange(toggled(statuses.value, status)),
      }))} />
    ) : null;
  }
  if (section === "format") {
    const held = counts?.formats.length ? FILE_TYPES.filter((type) => countOf(counts.formats, type) || fileType.includes(type)) : FILE_TYPES;
    return (
      <ValueList {...shared} values={held.map((type) => ({
        value: type, label: FILE_TYPE_LABELS[type], count: countOf(counts?.formats, type),
        chosen: fileType.includes(type), onPick: () => onFileTypeChange(toggled(fileType, type)),
      }))} />
    );
  }
  return facets ? <FacetValues facet={section} given={facets} shared={shared} /> : null;
}

function FacetValues({ facet, given, shared }: {
  facet: Facet; given: NonNullable<LibraryFiltersProps["facets"]>; shared: { section: FilterSection; name: string; onClear?: () => void };
}) {
  const { t } = useTranslation();
  const labels = useFacetLabels();
  const chosen = given.value[facet] ?? [];
  const { data: spellings = [] } = useQuery({
    queryKey: ["catalog", "spellings"],
    queryFn: () => window.api.catalog.authorSpellings(),
    enabled: facet === "author",
  });
  const tagMenu = (tag: string) => (
    <MoreMenu
      label={t("library:catalog.actions", { name: tag })}
      buttonClassName="mr-2 flex h-6 w-5 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
      actions={[
        {
          id: "rename", title: t("library:folders.rename"), icon: <Pencil size={13} />,
          onClick: () => given.onAskName({
            title: t("library:catalog.renameTag"),
            initial: tag,
            onConfirm: (name) => { if (name !== tag) void given.catalog.change(() => window.api.catalog.renameTag(tag, name)); },
          }),
        },
        { id: "remove", title: t("library:catalog.removeTag"), icon: <Trash2 size={13} />, onClick: () => void given.catalog.change(() => window.api.catalog.renameTag(tag, null)) },
      ]}
    />
  );

  return (
    <ValueList
      {...shared}
      before={facet === "author" && spellings.map((group) => (
        <Tip key={group[0]!.name} content={t("library:catalog.mergeAuthorsHint", { name: group[0]!.name })}>
          <button
            type="button"
            onClick={() => void given.catalog.change(() => window.api.catalog.mergeAuthors(group.slice(1).map((author) => author.name), group[0]!.name))}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs text-foreground-muted hover:bg-surface-muted hover:text-foreground"
          >
            <Combine size={14} className="shrink-0" />
            <span className="truncate">{group.map((author) => author.name).join(" = ")}</span>
          </button>
        </Tip>
      ))}
      values={(given.catalog.facets?.[facet] ?? []).map((entry) => ({
        value: entry.value, label: labels.value(facet, entry.value), count: entry.count,
        chosen: chosen.includes(entry.value), onPick: () => given.onChange(toggleFacet(given.value, facet, entry.value)),
        extra: facet === "tag" ? tagMenu(entry.value) : undefined,
      }))}
    />
  );
}
