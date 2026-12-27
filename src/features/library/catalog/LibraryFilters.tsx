import { useState } from "react";
import { ChevronDown, Pin, PinOff, SlidersHorizontal } from "lucide-react";
import Popover from "../../../components/ui/Popover";
import { useFittingCount } from "../../../hooks/useFittingCount";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useTranslation } from "../../../i18n";
import FilterValues, { FILTER_ICONS, useFilterSections, type FilterSection, type LibraryFiltersProps } from "./FilterValues";

export type { LibraryFiltersProps } from "./FilterValues";

const BUTTON = "flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm px-2 text-xs text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground aria-expanded:bg-surface-muted aria-expanded:text-foreground";
const FRAMED = "flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-sm border border-border-strong bg-surface px-3 font-medium text-xs text-foreground transition-colors hover:bg-surface-muted aria-expanded:bg-surface-muted";
const USUAL_PINS: FilterSection[] = ["status", "format", "sort"];

const Count = ({ value }: { value: number }) => (value > 0 ? <span className="shrink-0 tabular-nums text-foreground">{value}</span> : null);

interface PinsProps { value: FilterSection[]; onToggle: (section: FilterSection) => void }

/**
 * Every filter in one place. With `pins` each one can stay in the line of the
 * library; `counted` are the ones the button answers for.
 */
export default function LibraryFilters({ pins, counted, ...props }: LibraryFiltersProps & { pins?: PinsProps; counted?: FilterSection[] }) {
  const { t } = useTranslation();
  const { sections, nameOf, countIn } = useFilterSections(props);
  const [picked, setPicked] = useState<FilterSection | null>(null);
  const section = picked && sections.includes(picked) ? picked : sections[0]!;

  return (
    <Popover
      label={t("library:catalog.filters")}
      buttonClassName={FRAMED}
      button={<>
        <SlidersHorizontal size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
        {t("library:catalog.filters")}
        <Count value={(counted ?? sections).reduce((total, item) => total + countIn(item), 0)} />
      </>}
      className="h-96 w-[30rem] max-w-[calc(100vw-2rem)]"
    >
      <div className="flex min-h-0 flex-1">
        <div className="w-48 shrink-0 overflow-y-auto border-r border-border py-1">
          {sections.map((item) => {
            const Icon = FILTER_ICONS[item];
            const pinned = pins?.value.includes(item) ?? false;
            const pinLabel = t(pinned ? "library:catalog.unpin" : "library:catalog.pin");
            return (
              <div key={item} className={`group flex items-center ${item === section ? "bg-surface-muted text-foreground" : "text-foreground-muted hover:text-foreground"}`}>
                <button type="button" aria-pressed={item === section} onClick={() => setPicked(item)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 pl-3 pr-1 text-left text-xs">
                  <Icon size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{nameOf(item)}</span>
                  <Count value={countIn(item)} />
                </button>
                {pins && (
                  <button
                    type="button"
                    aria-pressed={pinned}
                    title={pinLabel}
                    aria-label={`${pinLabel}: ${nameOf(item)}`}
                    onClick={() => pins.onToggle(item)}
                    className={`mr-1 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-border-strong ${pinned ? "text-foreground" : "text-foreground-subtle opacity-50 hover:opacity-100"}`}
                  >
                    {pinned ? <Pin size={13} className="fill-current" aria-hidden /> : <PinOff size={13} aria-hidden />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <FilterValues key={section} section={section} {...props} />
      </div>
    </Popover>
  );
}

/** The pinned filters side by side, each one click away, and all of them in the button at the end. */
export function LibraryFilterBar(props: LibraryFiltersProps) {
  const { t } = useTranslation();
  const { sections, nameOf, countIn, sortLabel } = useFilterSections(props);
  const [pins, setPins] = useLocalStorage<FilterSection[]>("library_pinnedFilters", USUAL_PINS);
  const shown = sections.filter((section) => pins.includes(section));
  const [row, fitting] = useFittingCount<HTMLDivElement>(shown.join());
  const inLine = shown.slice(0, fitting);

  return (
    <div role="group" aria-label={t("library:catalog.filters")} className="flex min-w-0 flex-1 items-center justify-end gap-2 pr-3">
      <div ref={row} className="flex h-7 min-w-0 flex-1 flex-wrap justify-end gap-1 overflow-hidden">
        {shown.map((section, index) => {
          const Icon = FILTER_ICONS[section];
          return (
            <div key={section} className={`flex h-7 max-w-56 ${index >= fitting ? "invisible" : ""}`}>
              <Popover
                label={nameOf(section)}
                title={nameOf(section)}
                buttonClassName={`${BUTTON} min-w-0`}
                button={<>
                  <Icon size={14} className="shrink-0 text-foreground-subtle" aria-hidden />
                  <span className="truncate">{section === "sort" ? sortLabel : nameOf(section)}</span>
                  <Count value={countIn(section)} />
                  <ChevronDown size={12} className="shrink-0 text-foreground-subtle" aria-hidden />
                </>}
                className="max-h-96 w-64"
              >
                {(close) => <FilterValues section={section} onPicked={close} {...props} />}
              </Popover>
            </div>
          );
        })}
      </div>
      <LibraryFilters
        {...props}
        counted={sections.filter((section) => !inLine.includes(section))}
        pins={{ value: pins, onToggle: (section) => setPins(pins.includes(section) ? pins.filter((other) => other !== section) : [...pins, section]) }}
      />
    </div>
  );
}
