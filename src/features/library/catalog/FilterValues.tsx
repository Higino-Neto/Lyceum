import { useState } from "react";
import { Check, Combine, Pencil, Search, Trash2 } from "lucide-react";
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

/** What is not a book stays out until asked for. */
// eslint-disable-next-line react-refresh/only-export-components -- shared with LibraryFilters
export const USUAL_STATUSES: ReadingStatus[] = LIBRARY_STATUS_FILTER_VALUES.filter((status) => status !== "not_a_book");
const sameStatuses = (a: readonly ReadingStatus[], b: readonly ReadingStatus[]) => a.length === b.length && a.every((status) => b.includes(status));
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
  /** What is filtered by, in words; empty when the section filters nothing. */
  const chosenIn = (section: FilterSection): string[] => {
    if (section === "sort") return [];
    if (section === "format") return fileType.filter((type) => type !== "all").map((type) => FILE_TYPE_LABELS[type as keyof typeof FILE_TYPE_LABELS]);
    if (section === "status") return !statuses || sameStatuses(statuses.value, USUAL_STATUSES) ? [] : statuses.value.map((status) => t(READING_STATUS_LABEL_KEYS[status]));
    return (facets?.value[section] ?? []).map((value) => labels.value(section, value));
  };
  const isActive = (section: FilterSection) => (section === "status" ? Boolean(statuses) && !sameStatuses(statuses!.value, USUAL_STATUSES) : chosenIn(section).length > 0);
  const clear = (section: FilterSection) => {
    if (section === "format") onFileTypeChange([]);
    else if (section === "status") statuses?.onChange([...USUAL_STATUSES]);
    else if (section !== "sort" && facets) {
      const { [section]: _, ...rest } = facets.value;
      facets.onChange(rest);
    }
  };
  return { sections, nameOf, chosenIn, isActive, clear, sortLabel: t(SORT_LABELS[sort]) };
}

const ROW = "flex min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs hover:bg-surface-muted";
const BOX = "h-3.5 w-3.5 shrink-0 accent-primary";

/** The values of one filter, to tick. */
export default function FilterValues({ section, onPicked, ...props }: LibraryFiltersProps & { section: FilterSection; onPicked?: () => void }) {
  const { t } = useTranslation();
  const { sort, onSortChange, fileType, onFileTypeChange, statuses, counts } = props;
  const countOf = (list: OverviewCount[] | undefined, value: string) => list?.find((entry) => entry.value === value)?.count;

  if (section === "sort") {
    return (
      <div role="radiogroup" aria-label={t("library:filters.sortTitle")} className="min-w-0 flex-1 overflow-y-auto py-1">
        {(SORT_MENU.includes(sort) ? SORT_MENU : [sort, ...SORT_MENU]).map((option) => (
          <button key={option} type="button" role="radio" aria-checked={option === sort} onClick={() => { onSortChange(option); onPicked?.(); }} className={`${ROW} w-full ${option === sort ? "text-primary" : "text-foreground"}`}>
            <span className="flex-1 truncate">{t(SORT_LABELS[option])}</span>
            {option === sort && <Check size={14} className="shrink-0" aria-hidden />}
          </button>
        ))}
      </div>
    );
  }
  if (section === "status" && statuses) {
    return (
      <div role="group" aria-label={t("library:list.columns.status")} className="min-w-0 flex-1 overflow-y-auto py-1">
        {LIBRARY_STATUS_FILTER_VALUES.map((status) => (
          <div key={status} className="group flex items-center hover:bg-surface-muted">
            <label className={`${ROW} flex-1 text-foreground`}>
              <input type="checkbox" checked={statuses.value.includes(status)} onChange={() => statuses.onChange(toggled(statuses.value, status))} className={BOX} />
              <span className="flex-1 truncate">{t(READING_STATUS_LABEL_KEYS[status])}</span>
              <span className="tabular-nums text-foreground-subtle group-focus-within:hidden group-hover:hidden">{countOf(counts?.statuses, status) ?? ""}</span>
            </label>
            <button type="button" onClick={() => statuses.onChange([status])} aria-label={t("library:filters.onlyLabel", { name: t(READING_STATUS_LABEL_KEYS[status]) })} className="mr-2 hidden cursor-pointer rounded-sm px-1.5 py-0.5 text-[11px] text-foreground-muted hover:bg-border-strong hover:text-foreground group-focus-within:block group-hover:block">
              {t("library:filters.only")}
            </button>
          </div>
        ))}
      </div>
    );
  }
  if (section === "format") {
    const held = counts?.formats.length ? FILE_TYPES.filter((type) => countOf(counts.formats, type) || fileType.includes(type)) : FILE_TYPES;
    return (
      <div role="group" aria-label={t("library:filters.formatTitle")} className={`grid min-w-0 flex-1 content-start overflow-y-auto py-1 ${held.length > 8 ? "grid-cols-2" : ""}`}>
        {held.map((type) => (
          <label key={type} className={`${ROW} text-foreground`}>
            <input type="checkbox" checked={fileType.includes(type)} onChange={() => onFileTypeChange(toggled(fileType, type))} className={BOX} />
            <span className="flex-1 truncate">{FILE_TYPE_LABELS[type]}</span>
            <span className="tabular-nums text-foreground-subtle">{countOf(counts?.formats, type) ?? ""}</span>
          </label>
        ))}
      </div>
    );
  }
  return props.facets && section !== "status" ? <FacetValues key={section} facet={section} given={props.facets} /> : null;
}

function FacetValues({ facet, given }: { facet: Facet; given: NonNullable<LibraryFiltersProps["facets"]> }) {
  const { t } = useTranslation();
  const labels = useFacetLabels();
  const [query, setQuery] = useState("");
  const chosen = given.value[facet] ?? [];
  const { data: spellings = [] } = useQuery({
    queryKey: ["catalog", "spellings"],
    queryFn: () => window.api.catalog.authorSpellings(),
    enabled: facet === "author",
  });
  const wanted = normalizeText(query).trim();
  // The ticked ones first, as they were when the list opened.
  const [first] = useState(chosen);
  const values = (given.catalog.facets?.[facet] ?? [])
    .filter((entry) => !wanted || normalizeText(labels.value(facet, entry.value)).includes(wanted))
    .sort((a, b) => Number(first.includes(b.value)) - Number(first.includes(a.value)));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <label className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        <Search size={13} className="text-foreground-subtle" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={labels.facet(facet)}
          placeholder={labels.facet(facet)}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-input-placeholder [--focus-ring:transparent]"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {facet === "author" && !wanted && spellings.map((group) => (
          <Tip key={group[0]!.name} content={t("library:catalog.mergeAuthorsHint", { name: group[0]!.name })}>
            <button
              type="button"
              onClick={() => void given.catalog.change(() => window.api.catalog.mergeAuthors(group.slice(1).map((author) => author.name), group[0]!.name))}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs text-info hover:bg-surface-muted"
            >
              <Combine size={14} className="shrink-0" />
              <span className="truncate">{group.map((author) => author.name).join(" = ")}</span>
            </button>
          </Tip>
        ))}
        {values.slice(0, SHOWN_VALUES).map((entry) => (
          <div key={entry.value} className="group flex items-center hover:bg-surface-muted">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-foreground">
              <input type="checkbox" checked={chosen.includes(entry.value)} onChange={() => given.onChange(toggleFacet(given.value, facet, entry.value))} className={BOX} />
              <span className="flex-1 truncate">{labels.value(facet, entry.value)}</span>
              <span className="tabular-nums text-foreground-subtle">{entry.count}</span>
            </label>
            {facet === "tag" && (
              <MoreMenu
                label={t("library:catalog.actions", { name: entry.value })}
                buttonClassName="mr-2 flex h-6 w-5 cursor-pointer items-center justify-center rounded-sm text-foreground-subtle opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
                actions={[
                  {
                    id: "rename", title: t("library:folders.rename"), icon: <Pencil size={13} />,
                    onClick: () => given.onAskName({
                      title: t("library:catalog.renameTag"),
                      initial: entry.value,
                      onConfirm: (name) => { if (name !== entry.value) void given.catalog.change(() => window.api.catalog.renameTag(entry.value, name)); },
                    }),
                  },
                  { id: "remove", title: t("library:catalog.removeTag"), icon: <Trash2 size={13} />, onClick: () => void given.catalog.change(() => window.api.catalog.renameTag(entry.value, null)) },
                ]}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
