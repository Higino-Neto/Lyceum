import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

interface AnimatedModalProps {
  open: boolean;
  children: ReactNode;
  className?: string;
  backdropClassName?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /**
   * Dismisses the dialog: called on a backdrop click and on Escape. Leave it
   * out while the dialog must stay open (for example during a busy action).
   */
  onBackdropClick?: () => void;
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((element) => !element.closest("[inert]") && element.getClientRects().length > 0);
}

/**
 * Modal dialog shell: backdrop, enter/exit motion, and the keyboard behavior a
 * dialog needs: focus moves in when it opens, Tab stays inside, Escape closes
 * it, and focus returns to what was focused before.
 */
export default function AnimatedModal({
  open,
  children,
  className = "",
  backdropClassName = "",
  ariaLabel,
  ariaLabelledBy,
  onBackdropClick,
}: AnimatedModalProps) {
  const osReducedMotion = useReducedMotion();
  const reduceMotion = osReducedMotion ||
    (typeof document !== "undefined" && document.documentElement.dataset.reducedEffects === "true");
  const dialogRef = useRef<HTMLDivElement>(null);

  // Before the children come in: one with autoFocus takes focus before any effect.
  const previouslyFocused = useMemo(() => (open && document.activeElement instanceof HTMLElement ? document.activeElement : null), [open]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    // Children with autoFocus have already taken focus; otherwise start on the
    // first control so keyboard users land inside the dialog.
    if (dialog && !dialog.contains(document.activeElement)) {
      const focusable = focusableIn(dialog);
      // The close button comes first in the header, but the content is what matters.
      (focusable.find((element) => !element.hasAttribute("data-dialog-close")) ?? focusable[0] ?? dialog).focus({ preventScroll: true });
    }
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [open, previouslyFocused]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && onBackdropClick) {
      // Handled here so page-level Escape shortcuts do not also run.
      event.preventDefault();
      event.stopPropagation();
      onBackdropClick();
      return;
    }
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = focusableIn(dialogRef.current);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-backdrop ${backdropClassName}`}
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onBackdropClick?.();
          }}
        >
          <motion.div
            ref={dialogRef}
            className={`${className} outline-none`}
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            tabIndex={-1}
            onKeyDown={handleKeyDown}
            initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
            transition={reduceMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 430, damping: 34, mass: 0.72 }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
