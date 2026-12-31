import { useEffect } from "react";
import { X } from "lucide-react";
import type { ConversionQueueItem } from "../../contexts/ConversionQueueContext";
import { useTranslation } from "../../i18n/useTranslation";
import { ConversionWorkspace } from "./ConversionWorkspace";

interface ConversionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenConverted?: (item: ConversionQueueItem) => void;
}

export function ConversionDialog({ isOpen, onClose, onOpenConverted }: ConversionDialogProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[88] flex items-center justify-center bg-backdrop px-3 py-5"
      onMouseDown={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="conversion-dialog-title"
    >
      <div
        className="flex h-[min(860px,calc(100vh-40px))] w-full max-w-7xl overflow-hidden rounded border border-border-strong/90 bg-background shadow-2xl shadow-shadow"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-14 items-center justify-between border-b border-border bg-surface px-4 sm:px-6">
            <div className="min-w-0">
              <h2 id="conversion-dialog-title" className="truncate text-base font-semibold text-foreground">
                {t("conversion:dialog.title")}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded text-foreground-muted transition hover:bg-surface-muted hover:text-foreground"
              title={t("conversion:dialog.closeTitle")}
              aria-label={t("conversion:dialog.closeAriaLabel")}
            >
              <X size={17} />
            </button>
          </header>
          <ConversionWorkspace onClose={onClose} onOpenConverted={onOpenConverted} className="flex-1" />
        </div>
      </div>
    </div>
  );
}

export default function ConversionPage() {
  return <ConversionWorkspace />;
}
