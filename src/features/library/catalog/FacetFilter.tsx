import { useEffect, useRef, useState } from "react";
import { Combine, Filter, Pencil, Search, Trash2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import MoreMenu from "../../../components/ui/MoreMenu";
import { Tip } from "../../../components/ui/Tip";
import { FACETS, toggleFacet, type BookFacets, type Facet } from "../../../core/library/catalog";
import { normalizeText } from "../model/search";
import { useTranslation } from "../../../i18n";
import type { NameRequest } from "./NameDialog";
import { useFacetLabels, type Catalog } from "./useCatalog";

interface FacetFilterProps {
  catalog: Catalog;
  value: BookFacets;
  onChange: (value: BookFacets) => void;
  onAskName: (request: NameRequest) => void;
}

const SHOWN_VALUES = 200;

/** "Filters" button: every subject, tag, author... of the library with how many books it has. */
export default function FacetFilter({ catalog, value, onChange, onAskName }: FacetFilterProps) {
  const { t } = useTranslation();
  const labels = useFacetLabels();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Facet>("tag");
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const { facets } = catalog;
  const offered = FACETS.filter((facet) => (facets?.[facet].length ?? 0) > 0);
  const facet = offered.includes(picked) ? picked : offered[0];
  const count = Object.values(value).reduce((total, values) => total + values.length, 0);
  const { data: spellings = [] } = useQuery({
    queryKey: ["catalog", "spellings"],
    queryFn: () => window.api.catalog.authorSpellings(),
    enabled: open && facet === "author",
  });

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Element;
      // The menu of a tag is drawn outside of the panel.
      if (!ref.current?.contains(target) && !target.closest?.("[role=menu],[role=dialog]")) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (offered.length === 0 || !facet) return null;
  const wanted = normalizeText(query).trim();
  const values = facets![facet].filter((entry) => !wanted || normalizeText(labels.value(facet, entry.value)).includes(wanted));

  return (
    <div ref={ref} className="relative min-w-0 flex-[1_1_100px] sm:flex-none">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
        className={`flex h-9 w-full cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-xs transition-colors sm:w-auto ${
          count > 0 ? "border-primary/50 bg-primary-muted text-primary" : "border-border bg-surface text-foreground hover:border-border-strong"
        }`}
      >
        <Filter size={14} className="shrink-0 text-foreground-subtle" />
        {t("library:catalog.filters")}
        {count > 0 && <span className="tabular-nums">{count}</span>}
      </button>
      {open && (
        <div role="group" aria-label={t("library:catalog.filters")} className="absolute right-0 top-full z-50 mt-1 flex h-80 w-[30rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-sm border border-border-strong bg-surface shadow-xl">
          <div className="w-36 shrink-0 overflow-y-auto border-r border-border py-1">
            {offered.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={item === facet}
                onClick={() => { setPicked(item); setQuery(""); }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs ${item === facet ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:text-foreground"}`}
              >
                {labels.facet(item)}
                {value[item] && <span className="tabular-nums text-primary">{value[item].length}</span>}
              </button>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <label className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
              <Search size={13} className="text-foreground-subtle" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={labels.facet(facet)}
                placeholder={labels.facet(facet)}
                className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-input-placeholder"
              />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {facet === "author" && !wanted && spellings.map((group) => (
                <Tip key={group[0]!.name} content={t("library:catalog.mergeAuthorsHint", { name: group[0]!.name })}>
                  <button
                    type="button"
                    onClick={() => void catalog.change(() => window.api.catalog.mergeAuthors(group.slice(1).map((author) => author.name), group[0]!.name))}
                    className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs text-info hover:bg-surface-muted"
                  >
                    <Combine size={14} className="shrink-0" />
                    <span className="truncate">{group.map((author) => author.name).join(" = ")}</span>
                  </button>
                </Tip>
              ))}
              {values.slice(0, SHOWN_VALUES).map((entry) => {
                const checked = value[facet]?.includes(entry.value) ?? false;
                return (
                  <div key={entry.value} className="group flex items-center hover:bg-surface-muted">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-1.5 text-xs text-foreground">
                      <input type="checkbox" checked={checked} onChange={() => onChange(toggleFacet(value, facet, entry.value))} className="h-3.5 w-3.5 shrink-0 accent-primary" />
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
                            onClick: () => onAskName({
                              title: t("library:catalog.renameTag"),
                              initial: entry.value,
                              onConfirm: (name) => { if (name !== entry.value) void catalog.change(() => window.api.catalog.renameTag(entry.value, name)); },
                            }),
                          },
                          { id: "remove", title: t("library:catalog.removeTag"), icon: <Trash2 size={13} />, onClick: () => void catalog.change(() => window.api.catalog.renameTag(entry.value, null)) },
                        ]}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The filters in use, one click from going away. */
export function FacetChips({ value, onChange }: { value: BookFacets; onChange: (value: BookFacets) => void; }) {
  const { t } = useTranslation();
  const labels = useFacetLabels();
  const chosen = FACETS.flatMap((facet) => (value[facet] ?? []).map((item) => ({ facet, item })));
  if (chosen.length === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5">
      {chosen.map(({ facet, item }) => (
        <button
          key={`${facet}:${item}`}
          type="button"
          title={t("library:catalog.removeFilter")}
          onClick={() => onChange(toggleFacet(value, facet, item))}
          className="flex h-7 max-w-64 cursor-pointer items-center gap-1.5 rounded-sm bg-primary-muted px-2 text-xs text-primary"
        >
          <span className="truncate">{labels.value(facet, item)}</span>
          <X size={12} className="shrink-0" />
        </button>
      ))}
    </div>
  );
}
