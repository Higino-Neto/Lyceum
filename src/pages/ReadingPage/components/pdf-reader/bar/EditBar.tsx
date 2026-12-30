import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Check, Download, ImagePlus, MousePointer2, PenLine, Redo2, Trash2, Type, Undo2 } from "lucide-react";
import toast from "react-hot-toast";
import { useTranslation } from "../../../../../i18n";
import { ColorPicker } from "../../../../../components/ui/ColorPicker";
import { NumberField } from "../../../../../components/ui/NumberField";
import { ToolbarButton } from "../../browser/ToolbarButton";
import type { EditCommand, EditState, EditTool } from "../pdfBridgeProtocol";

/** Printed on the page itself, whatever the theme of the app. */
const COLORS = ["#1d1d20", "#d92d20", "#e8730c", "#1f8a4c", "#1d5fd1", "#7a3fc4"];

interface EditBarProps {
  state: EditState;
  modified: boolean;
  send: (command: EditCommand) => void;
  onSave: () => void;
  onDone: () => void;
  /** The keys go back to the page: writing goes on, and Ctrl+Z works. */
  onRelease: () => void;
}

const HOLD_MS = 400;
/** A field to type in, or what opens one, keeps the keys. */
const KEEPS_KEYS = "input:not([type=range]), [aria-haspopup]";

const Divider = () => <span className="mx-1.5 h-4 w-px flex-shrink-0 bg-border-strong" />;

/** The tools that write and draw on a PDF, under the reader bar. */
export function EditBar({ state, modified, send, onSave, onDone, onRelease }: EditBarProps) {
  const { t } = useTranslation();
  const [color, setColor] = useState(COLORS[0]!);
  const [textSize, setTextSize] = useState(14);
  const [thickness, setThickness] = useState(2);
  const { tool, kind } = state;
  // The tool in the hand, or else what is selected on the page.
  const active = tool === "text" || tool === "draw" ? tool : kind === "text" || kind === "draw" ? kind : null;
  const shown = kind === active && state.color ? state.color : color;
  // What the hand is choosing, until the page has answered: the bar would jump back under it.
  const [held, setHeld] = useState<number | null>(null);
  const letGo = useRef(0);
  const hold = (value: number) => {
    setHeld(value);
    window.clearTimeout(letGo.current);
    letGo.current = window.setTimeout(() => setHeld(null), HOLD_MS);
  };
  useEffect(() => () => window.clearTimeout(letGo.current), []);
  const sizeOf = (own: number) => held ?? (kind === active && state.size !== null ? Math.round(state.size) : own);
  useEffect(() => {
    // PDF.js would start from the ink of the interface: white, on white paper.
    if (tool === "text" || tool === "draw") send({ color, textSize, thickness });
    // Changes made later are sent as they are made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, send]);

  const release = (event: PointerEvent<HTMLElement>) => {
    if ((event.target as Element).closest(KEEPS_KEYS)) return;
    // On the window: the size may be let go outside the bar.
    window.addEventListener("pointerup", () => setTimeout(onRelease), { once: true });
  };
  const pickImage = async () => {
    const path = await window.api.openImageDialog();
    if (!path) return;
    const image: unknown = await window.api.readImageDataUrl(path);
    if (typeof image === "string" && image.startsWith("data:image/")) send({ image });
    else toast.error(t("pdf:edit.imageFailed"));
  };
  const paint = (next: string) => {
    setColor(next);
    send({ color: next });
  };
  const toolButton = (id: EditTool | "image", icon: ReactNode, onClick = () => send({ tool: id === "image" || tool === id ? "select" : id })) => (
    <button
      type="button"
      aria-pressed={tool === id}
      title={t(`pdf:edit.${id}`)}
      onClick={onClick}
      className={`flex h-8 flex-shrink-0 items-center gap-2 rounded-md px-2.5 text-[13px] transition-colors ${tool === id ? "bg-primary-muted text-primary" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
    >
      {icon}
      <span className="@max-[720px]:hidden">{t(`pdf:edit.${id}`)}</span>
    </button>
  );
  const own = !COLORS.includes(shown);
  const size = active === "draw"
    ? { value: sizeOf(thickness), min: 1, max: 20, change: (value: number) => { hold(value); setThickness(value); send({ thickness: value }); } }
    : { value: sizeOf(textSize), min: 6, max: 200, change: (value: number) => { hold(value); setTextSize(value); send({ textSize: value }); } };

  return (
    <div role="toolbar" aria-label={t("pdf:bar.edit")} className="@container relative border-b border-border bg-surface" onPointerDown={release}>
      <div className="flex h-11 items-center gap-0.5 overflow-x-auto px-2">
        {toolButton("select", <MousePointer2 size={16} />)}
        {toolButton("text", <Type size={16} />)}
        {toolButton("draw", <PenLine size={16} />)}
        {toolButton("image", <ImagePlus size={16} />, () => void pickImage())}
        {active && (
          <>
            <Divider />
            <span role="radiogroup" aria-label={t("pdf:edit.color")} className="flex flex-shrink-0 items-center">
              {COLORS.map((item) => (
                <button key={item} type="button" role="radio" aria-checked={shown === item} aria-label={item} onClick={() => paint(item)} className="grid h-8 w-6 place-items-center">
                  <span className={`h-4 w-4 rounded-full border border-border-strong ${shown === item ? "ring-2 ring-foreground ring-offset-1 ring-offset-surface" : ""}`} style={{ background: item }} />
                </button>
              ))}
              <ColorPicker label={t("pdf:look.papers.own")} value={shown} onChange={paint}>
                {(trigger) => (
                  <button type="button" {...trigger} aria-label={t("pdf:look.papers.own")} title={t("pdf:look.papers.own")} className="grid h-8 w-6 place-items-center">
                <span className={`h-4 w-4 rounded-full border border-border-strong ${own ? "ring-2 ring-foreground ring-offset-1 ring-offset-surface" : ""}`} style={{ background: own ? shown : "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)" }} />
                  </button>
                )}
              </ColorPicker>
            </span>
            <Divider />
            <span title={t(active === "draw" ? "pdf:edit.thickness" : "pdf:look.size")} className="flex flex-shrink-0 items-center gap-1.5">
              <input
                type="range"
                aria-label={t(active === "draw" ? "pdf:edit.thickness" : "pdf:look.size")}
                min={size.min}
                max={size.max}
                value={size.value}
                onChange={(event) => size.change(Number(event.target.value))}
                className="h-1 w-24 cursor-pointer accent-primary"
              />
              <NumberField bare label={t(active === "draw" ? "pdf:edit.thickness" : "pdf:look.size")} min={size.min} max={size.max} value={size.value} onChange={size.change} />
            </span>
          </>
        )}
        <Divider />
        <ToolbarButton label={`${t("pdf:edit.undo")} (Ctrl+Z)`} disabled={!state.canUndo} onClick={() => send({ run: "undo" })}><Undo2 size={16} /></ToolbarButton>
        <ToolbarButton label={`${t("pdf:edit.redo")} (Ctrl+Y)`} disabled={!state.canRedo} onClick={() => send({ run: "redo" })}><Redo2 size={16} /></ToolbarButton>
        <ToolbarButton label={`${t("common:actions.delete")} (Del)`} disabled={!state.selected} onClick={() => send({ run: "delete" })}><Trash2 size={16} /></ToolbarButton>
        <span className="min-w-2 flex-1" />
        <button
          type="button"
          onClick={onSave}
          title={t("pdf:save.title")}
          className={`flex h-8 flex-shrink-0 items-center gap-2 rounded-md px-3 text-[13px] transition-colors ${modified ? "bg-primary font-semibold text-primary-foreground hover:bg-primary-hover" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"}`}
        >
          <Download size={15} />
          <span className="@max-[720px]:hidden">{t("pdf:save.title")}</span>
        </button>
        <ToolbarButton label={t("pdf:bar.editDone")} onClick={onDone}><Check size={16} /></ToolbarButton>
      </div>
    </div>
  );
}
