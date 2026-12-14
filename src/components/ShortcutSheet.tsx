import { Keyboard } from "lucide-react";
import Dialog from "./ui/Dialog";
import { Keys } from "./ui/Tip";
import { useTranslation, type TranslationKey } from "../i18n";

type Row = [keys: string[], label: TranslationKey];

/** Opens the shortcut sheet from anywhere (a ⌨ button, a menu). */
export const OPEN_SHORTCUTS_EVENT = "lyceum:open-shortcuts";

/** Every keyboard and mouse shortcut in one place, so screens don't have to spell them out. */
export default function ShortcutSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const click = t("common:shortcuts.keys.click");
  const right = t("common:shortcuts.keys.rightClick");
  const sections: Array<[TranslationKey, Row[]]> = [
    ["common:shortcuts.sections.general", [
      [["?"], "common:shortcuts.items.sheet"],
      [["Esc"], "common:shortcuts.items.focusNav"],
      [["1", "…", "9"], "common:shortcuts.items.routes"],
      [["Ctrl", "+"], "common:shortcuts.items.zoomIn"],
      [["Ctrl", "−"], "common:shortcuts.items.zoomOut"],
      [["Ctrl", "0"], "common:shortcuts.items.zoomReset"],
    ]],
    ["common:shortcuts.sections.reader", [
      [["Ctrl", "L"], "common:shortcuts.items.omnibox"],
      [["Ctrl", "T"], "common:shortcuts.items.newTab"],
      [["Ctrl", "\\"], "common:shortcuts.items.split"],
      [["F11"], "common:shortcuts.items.focus"],
      [["Enter"], "common:shortcuts.items.openHere"],
      [["Alt", "Enter"], "common:shortcuts.items.openNewTab"],
      [["Shift", "Enter"], "common:shortcuts.items.openSplit"],
    ]],
    ["common:shortcuts.sections.notes", [
      [["Enter"], "common:shortcuts.items.noteSave"],
      [["Shift", "Enter"], "common:shortcuts.items.noteNewLine"],
      [["Ctrl", "Enter"], "common:shortcuts.items.noteOpen"],
      [["[["], "common:shortcuts.items.noteLink"],
      [["/"], "common:shortcuts.items.noteSearch"],
      [["A"], "common:shortcuts.items.noteAttach"],
      [["Shift", click], "common:shortcuts.items.noteGraphLink"],
    ]],
    ["common:shortcuts.sections.lists", [
      [["Shift", click], "common:shortcuts.items.range"],
      [["Ctrl", click], "common:shortcuts.items.toggle"],
      [["Del"], "common:shortcuts.items.delete"],
      [["Ctrl", "Enter"], "common:shortcuts.items.confirm"],
    ]],
    ["common:shortcuts.sections.riffle", [
      [[click], "common:shortcuts.items.edgeGo"],
      [[right], "common:shortcuts.items.edgeRiffle"],
      [[t("common:shortcuts.keys.wheel")], "common:shortcuts.items.edgeZoom"],
      [[t("common:shortcuts.keys.arrows")], "common:shortcuts.items.riffleMove"],
      [["PgUp", "PgDn"], "common:shortcuts.items.riffleJump"],
      [[right], "common:shortcuts.items.rifflePick"],
    ]],
  ];

  return (
    <Dialog open={open} onClose={onClose} title={t("common:shortcuts.title")} icon={<Keyboard size={16} className="text-foreground-subtle" />} widthClassName="max-w-3xl">
      <div className="grid max-h-[70vh] gap-x-8 gap-y-5 overflow-y-auto sm:grid-cols-2">
        {sections.map(([title, rows]) => (
          <section key={title}>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">{t(title)}</h3>
            <ul>
              {rows.map(([keys, label]) => (
                <li key={`${label}-${keys.join()}`} className="flex items-center justify-between gap-3 py-1 text-sm text-foreground-muted">
                  <span className="min-w-0 truncate">{t(label)}</span>
                  <Keys keys={keys} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
