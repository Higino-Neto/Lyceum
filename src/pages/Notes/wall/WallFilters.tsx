import { ListTree, SlidersHorizontal } from "lucide-react";
import Popover from "../../../components/ui/Popover";
import { Segments } from "../../../components/ui/Segments";
import { NOTE_COLORS } from "../../../core/notes";
import { NOTE_SWATCHES } from "../../../features/notes/noteColors";
import { useTranslation } from "../../../i18n";
import { countFilters, NO_FILTER, type WallFilter } from "./wallFilter";

const WALL_BUTTON = "relative grid h-10 w-10 shrink-0 place-items-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground";

export function WallFilters({ value, onChange, tags }: { value: WallFilter; onChange: (value: WallFilter) => void; tags: { tag: string; count: number }[] }) {
  const { t } = useTranslation();
  const active = countFilters(value);
  return (
    <Popover
      label={t("notes:page.filters")}
      title={t("notes:page.filters")}
      buttonClassName={WALL_BUTTON}
      className="w-72 rounded-lg"
      button={(
        <>
          <SlidersHorizontal size={18} />
          {active > 0 && <span className="absolute right-0.5 top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[11px] font-bold tabular-nums text-primary-foreground">{active}</span>}
        </>
      )}
    >
      <div className="flex flex-col gap-3 overflow-y-auto p-3.5">
        <Segments
          value={value.mine ? "mine" : "all"}
          onChange={(next) => onChange({ ...value, mine: next === "mine" })}
          label={t("notes:notebook.kindLabel")}
          className="h-9 shrink-0"
          items={[{ value: "all", label: t("notes:notebook.kindAll") }, { value: "mine", label: t("notes:wall.mine") }]}
        />
        <div role="group" aria-label={t("notes:color.label")} className="flex justify-between">
          {[...NOTE_COLORS, "none" as const].map((color) => (
            <button
              key={color}
              type="button"
              aria-pressed={value.color === color}
              title={t(`notes:color.${color}`)}
              aria-label={t(`notes:color.${color}`)}
              onClick={() => onChange({ ...value, color: value.color === color ? null : color })}
              className="grid h-10 w-10 place-items-center rounded-md hover:bg-surface-muted"
            >
              <span
                className={`h-5 w-5 rounded-full ${color === "none" ? "border border-dashed border-foreground-subtle" : ""} ${value.color === color ? "ring-2 ring-foreground ring-offset-2 ring-offset-surface" : ""}`}
                style={color === "none" ? undefined : { backgroundColor: NOTE_SWATCHES[color] }}
              />
            </button>
          ))}
        </div>
        {tags.length > 0 && (
          <div role="group" aria-label={t("notes:page.tags")} className="flex flex-wrap gap-1.5">
            {tags.map(({ tag, count }) => (
              <button
                key={tag}
                type="button"
                aria-pressed={value.tag === tag}
                onClick={() => onChange({ ...value, tag: value.tag === tag ? null : tag })}
                className={`h-8 max-w-full truncate rounded-full px-3 text-[13px] font-medium ${value.tag === tag ? "bg-primary text-primary-foreground" : "bg-surface-muted text-foreground hover:bg-border"}`}
              >
                #{tag} <span className="tabular-nums opacity-70">{count}</span>
              </button>
            ))}
          </div>
        )}
        {active > 0 && (
          <button type="button" onClick={() => onChange(NO_FILTER)} className="self-start text-[13px] text-foreground-muted underline-offset-2 hover:text-foreground hover:underline">
            {t("notes:notebook.clearFilters")}
          </button>
        )}
      </div>
    </Popover>
  );
}

/** A way to a far chapter, in books with many notes. */
export function ChapterList({ chapters, onGo }: { chapters: { name: string; count: number }[]; onGo: (name: string) => void }) {
  const { t } = useTranslation();
  return (
    <Popover label={t("notes:wall.chapters")} title={t("notes:wall.chapters")} buttonClassName={WALL_BUTTON} className="w-80 rounded-lg" button={<ListTree size={18} />}>
      {(close) => (
        <ul className="max-h-[60vh] overflow-y-auto p-1.5">
          {chapters.map(({ name, count }) => (
            <li key={name}>
              <button
                type="button"
                onClick={() => { close(); onGo(name); }}
                className="flex min-h-9 w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground"
              >
                <span className="flex-1">{name}</span>
                <span className="text-[13px] tabular-nums text-foreground-subtle">{count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}
