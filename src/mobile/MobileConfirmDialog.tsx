/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { translate } from "../i18n";

type Confirm = (message: string) => Promise<boolean>;
type ChoiceOptions = {
  /** Heading instead of the generic "Confirm action". */
  title?: string;
  /** Choices as a full-width list (picking one of several places, not confirming). */
  list?: boolean;
};
type Choice = (message: string, options: { value: string; label: string }[], extra?: ChoiceOptions) => Promise<string | null>;
const ChoiceContext = createContext<Choice | null>(null);
const ConfirmContext = createContext<Confirm | null>(null);

export function MobileConfirmProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string>();
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [extra, setExtra] = useState<ChoiceOptions>({});
  const pending = useRef<((answer: string | null) => void) | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const finish = useCallback((answer: string | null) => {
    dialog.current?.close();
    pending.current?.(answer);
    pending.current = null;
    setMessage(undefined);
    previousFocus.current?.focus();
  }, []);
  const choose = useCallback<Choice>((text, choices, more) => {
    // A second operation cannot silently approve the first one.
    pending.current?.(null);
    previousFocus.current = document.activeElement as HTMLElement;
    setMessage(text);
    setOptions(choices);
    setExtra(more ?? {});
    return new Promise((resolve) => { pending.current = resolve; });
  }, []);
  const confirm = useCallback<Confirm>(message => choose(message, [{ value: "confirm", label: translate("mobile:confirm.confirm") }]).then(answer => answer === "confirm"), [choose]);
  useEffect(() => {
    if (message && !dialog.current?.open) dialog.current?.showModal();
  }, [message]);
  useEffect(() => () => { pending.current?.(null); }, []);
  return <ConfirmContext.Provider value={confirm}><ChoiceContext.Provider value={choose}>
    {children}
    <dialog ref={dialog} aria-labelledby="mobile-confirm-title" aria-describedby="mobile-confirm-message"
      onCancel={(event) => { event.preventDefault(); finish(null); }}
      className="m-auto w-[calc(100%-32px)] max-w-md rounded-2xl border border-border-strong bg-background p-5 text-foreground backdrop:bg-backdrop">
      <h2 id="mobile-confirm-title" className="text-lg font-semibold">{extra.title ?? translate("mobile:confirm.title")}</h2>
      <p id="mobile-confirm-message" className="my-4 text-sm leading-6 text-foreground">{message}</p>
      {extra.list ? (
        <div className="grid gap-2">
          {options.map(option => <button key={option.value} type="button" className="min-h-12 rounded-xl bg-surface-muted px-4 py-3 text-left text-sm font-medium" onClick={() => finish(option.value)}>{option.label}</button>)}
          <button autoFocus type="button" className="mt-1 min-h-11 rounded-xl px-4 py-2 text-sm text-foreground-muted" onClick={() => finish(null)}>{translate("mobile:confirm.cancel")}</button>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-3">
          <button autoFocus type="button" className="rounded-xl bg-surface-muted px-4 py-3" onClick={() => finish(null)}>{translate("mobile:confirm.cancel")}</button>
          {options.map(option => <button key={option.value} type="button" className="rounded-xl bg-primary px-4 py-3 text-primary-foreground" onClick={() => finish(option.value)}>{option.label}</button>)}
        </div>
      )}
    </dialog>
  </ChoiceContext.Provider></ConfirmContext.Provider>;
}

export function useMobileConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error(translate("mobile:confirm.providerMissing"));
  return confirm;
}

export function useMobileChoice() { const choose = useContext(ChoiceContext); if (!choose) throw new Error(translate("mobile:confirm.providerMissing")); return choose; }
