import { useState } from "react";
import { ArrowDownUp, ChevronDown, SlidersHorizontal, X } from "lucide-react";
import Popover from "../../../components/ui/Popover";
import { useFittingCount } from "../../../hooks/useFittingCount";
import { useTranslation } from "../../../i18n";
import FilterValues, { useFilterSections, type FilterSection, type LibraryFiltersProps } from "./FilterValues";

export type { LibraryFiltersProps } from "./FilterValues";

const BUTTON = "flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm px-2 text-xs transition-colors";
const IDLE = "text-foreground-muted hover:bg-surface-muted hover:text-foreground aria-expanded:bg-surface-muted aria-expanded:text-foreground";
const ON = "bg-primary-muted text-primary";

/** One button with every filter: all of them, or the ones a bar has no room for. */
export default function LibraryFilters({ only, buttonClassName, ...props }: LibraryFiltersProps & { only?: FilterSection[]; buttonClassName?: string }) {
  const { t } = useTranslation();
  const { sections, nameOf, chosenIn, isActive } = useFilterSections(props);
  const [picked, setPicked] = useState<FilterSection | null>(null);
  const offered = only ? sections.filter((section) => only.includes(section)) : sections;
  const section = picked && offered.includes(picked) ? picked : offered[0]!;
  const count = offered.reduce((total, item) => total + (isActive(item) ? Math.max(1, chosenIn(item).length) : 0), 0);
  if (offered.length === 0) return null;

  return (
    <Popover
      label={t("library:catalog.filters")}
      buttonClassName={buttonClassName ? `${buttonClassName} ${count > 0 ? ON : IDLE}` : `flex h-9 flex-none cursor-pointer items-center gap-1.5 rounded-sm border px-3 text-xs transition-colors ${
        count > 0 ? "border-primary/50 bg-primary-muted text-primary" : "border-border bg-surface text-foreground hover:border-border-strong"
      }`}
      button={<>
        <SlidersHorizontal size={14} className="shrink-0" aria-hidden />
        {t("library:catalog.filters")}
        {count > 0 && <span className="tabular-nums">{count}</span>}
      </>}
      className="h-96 w-[32rem] max-w-[calc(100vw-2rem)]"
    >
      <div className="flex min-h-0 flex-1">
        <div className="w-36 shrink-0 overflow-y-auto border-r border-border py-1">
          {offered.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === section}
              onClick={() => setPicked(item)}
              className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs ${item === section ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:text-foreground"}`}
            >
              <span className="truncate">{nameOf(item)}</span>
              {isActive(item) && <span className="tabular-nums text-primary">{chosenIn(item).length}</span>}
            </button>
          ))}
        </div>
        <FilterValues section={section} {...props} />
      </div>
    </Popover>
  );
}

/** The filters side by side, each one click away. What has no room goes to one button at the end. */
export function LibraryFilterBar(props: LibraryFiltersProps) {
  const { t } = useTranslation();
  const { sections, nameOf, chosenIn, isActive, clear, sortLabel } = useFilterSections(props);
  const filters = sections.filter((section) => section !== "sort");
  const [row, fitting] = useFittingCount<HTMLDivElement>(filters.join());
  const hidden = filters.slice(fitting);

  return (
    <div role="group" aria-label={t("library:catalog.filters")} className="flex min-w-0 flex-1 items-center justify-end gap-1">
      <div ref={row} className="flex h-7 min-w-0 flex-1 flex-wrap justify-end gap-1 overflow-hidden">
        {filters.map((section, index) => {
          const chosen = chosenIn(section);
          const active = isActive(section);
          return (
            <div key={section} className={`flex h-7 max-w-56 items-center rounded-sm ${active ? ON : ""} ${index >= fitting ? "invisible" : ""}`}>
              <Popover
                label={nameOf(section)}
                buttonClassName={`${BUTTON} min-w-0 ${active ? "" : IDLE}`}
                button={<>
                  <span className="truncate">{active ? chosen[0] ?? nameOf(section) : nameOf(section)}{chosen.length > 1 && ` +${chosen.length - 1}`}</span>
                  {!active && <ChevronDown size={12} className="shrink-0 text-foreground-subtle" aria-hidden />}
                </>}
                className={section === "status" || section === "format" ? "max-h-96 w-56" : "h-96 w-72"}
              >
                <FilterValues section={section} {...props} />
              </Popover>
              {active && (
                <button type="button" onClick={() => clear(section)} title={t("library:catalog.removeFilter")} aria-label={`${t("library:catalog.removeFilter")}: ${nameOf(section)}`} className="flex h-7 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-primary/20">
                  <X size={12} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {hidden.length > 0 && <LibraryFilters {...props} only={hidden} buttonClassName={BUTTON} />}
      <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
      <Popover
        label={t("library:filters.sortTitle")}
        title={t("library:filters.sortTitle")}
        buttonClassName={`${BUTTON} shrink-0 ${IDLE}`}
        button={<><ArrowDownUp size={13} className="shrink-0 text-foreground-subtle" aria-hidden /><span className="hidden sm:inline">{sortLabel}</span></>}
        className="max-h-[28rem] w-56"
      >
        {(close) => <FilterValues section="sort" onPicked={close} {...props} />}
      </Popover>
    </div>
  );
}
