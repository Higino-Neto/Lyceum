import { useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "../../i18n";
import AnimatedModal from "./AnimatedModal";

interface DialogProps {
  open: boolean;
  title: ReactNode;
  /** Small icon shown before the title. */
  icon?: ReactNode;
  /** Escape and backdrop click. Leave it out while the dialog must stay open. */
  onClose?: () => void;
  /** Wraps the dialog in a form: Enter in a field submits it. */
  onSubmit?: () => void;
  /** Usually a <DialogActions />. */
  footer?: ReactNode;
  children?: ReactNode;
  /** Width class; defaults to a small dialog. */
  widthClassName?: string;
}

/**
 * Standard small dialog: titled header, body and footer actions. Keyboard and
 * focus behavior come from AnimatedModal.
 */
export default function Dialog({
  open,
  title,
  icon,
  onClose,
  onSubmit,
  footer,
  children,
  widthClassName = "max-w-md",
}: DialogProps) {
  const titleId = useId();
  const content = (
    <>
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        {icon}
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {/* Dialogs with a footer already close from its buttons. */}
        {onClose && !footer && <DialogClose onClose={onClose} />}
      </div>
      {children && <div className="space-y-3 p-4">{children}</div>}
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border p-4">{footer}</div>}
    </>
  );

  return (
    <AnimatedModal
      open={open}
      ariaLabelledBy={titleId}
      onBackdropClick={onClose}
      backdropClassName="px-4"
      className={`w-full ${widthClassName} rounded-sm border border-border bg-surface shadow-2xl`}
    >
      {onSubmit ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {content}
        </form>
      ) : content}
    </AnimatedModal>
  );
}

/** The X at the end of the header of a dialog. */
export function DialogClose({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <button type="button" data-dialog-close disabled={disabled} onClick={onClose} title={t("common:actions.close")} aria-label={t("common:actions.close")} className="-my-1 ml-auto flex h-8 w-8 flex-shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50">
      <X size={16} />
    </button>
  );
}

interface DialogActionsProps {
  cancelLabel: ReactNode;
  confirmLabel: ReactNode;
  onCancel: () => void;
  /** Omit inside a Dialog with onSubmit: the confirm button submits the form. */
  onConfirm?: () => void;
  tone?: "primary" | "danger";
  confirmDisabled?: boolean;
  cancelDisabled?: boolean;
}

/** Cancel + confirm buttons for a Dialog footer. */
export function DialogActions({
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
  tone = "primary",
  confirmDisabled = false,
  cancelDisabled = false,
}: DialogActionsProps) {
  const confirmTone = tone === "danger"
    ? "bg-destructive text-destructive-foreground hover:bg-destructive-hover"
    : "bg-primary text-primary-foreground hover:bg-primary-hover";
  return (
    <>
      <button
        type="button"
        onClick={onCancel}
        disabled={cancelDisabled}
        className="cursor-pointer whitespace-nowrap rounded-sm px-4 py-2 text-sm text-foreground-muted hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {cancelLabel}
      </button>
      <button
        type={onConfirm ? "button" : "submit"}
        onClick={onConfirm}
        disabled={confirmDisabled}
        className={`cursor-pointer whitespace-nowrap rounded-sm px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${confirmTone}`}
      >
        {confirmLabel}
      </button>
    </>
  );
}
