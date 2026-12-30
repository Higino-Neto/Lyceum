import { Globe, LoaderCircle, WandSparkles } from "lucide-react";
import { Tip } from "../../../components/ui/Tip";
import { useTranslation } from "../../../i18n";
import { useEditorContext } from "./useEditor";

const BUTTON = "flex h-11 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-border bg-surface text-sm text-foreground transition-colors hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40";

/** Beside the title, which is what the catalogs are asked for. `fill`: also offers to complete what is missing. */
export default function WebActions({ disabled, fill = false, onSearch }: { disabled: boolean; fill?: boolean; onSearch?: () => void }) {
  const { t } = useTranslation();
  const editor = useEditorContext();
  const waiting = Boolean(editor.progress);
  return (
    <>
      <button type="button" disabled={waiting || disabled} onClick={() => { onSearch?.(); void editor.search(); }} className={`${BUTTON} px-3`}>
        {waiting ? <LoaderCircle size={15} className="animate-spin" aria-hidden /> : <Globe size={15} aria-hidden />}
        {t("library:detail.coverFromWeb")}
      </button>
      {fill && (
        <Tip content={t("library:metadata.fillHint")}>
          <button type="button" aria-label={t("library:metadata.fill")} disabled={!editor.canFill || waiting || disabled} onClick={() => void editor.fill()} className={`${BUTTON} w-11`}>
            <WandSparkles size={16} aria-hidden />
          </button>
        </Tip>
      )}
    </>
  );
}
