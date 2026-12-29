import { useEffect, useRef } from "react";
import { useTranslation } from "../i18n";

const SITE = "https://higino-neto.github.io/Lyceum/#android";
const TOLD = "lyceum_new_app_told";
const DAY = 24 * 3600_000;

/** This app stopped at 1.36: says where the new one is, at most once a day. */
export default function NewAppNotice() {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (Date.now() - Number(localStorage.getItem(TOLD) ?? 0) < DAY) return;
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = () => {
    localStorage.setItem(TOLD, String(Date.now()));
    dialog.current?.close();
  };
  return (
    <dialog ref={dialog} aria-labelledby="new-app-title" onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto w-[calc(100%-32px)] max-w-md rounded-2xl border border-border-strong bg-background p-5 text-foreground backdrop:bg-backdrop">
      <h2 id="new-app-title" className="text-lg font-semibold">{t("mobile:newApp.title")}</h2>
      <p className="my-4 text-sm leading-6 text-foreground-muted">{t("mobile:newApp.body")}</p>
      <div className="flex justify-end gap-3">
        <button type="button" className="rounded-xl bg-surface-muted px-4 py-3" onClick={close}>{t("mobile:newApp.later")}</button>
        <button type="button" autoFocus className="rounded-xl bg-primary px-4 py-3 text-primary-foreground"
          onClick={() => { close(); window.open(SITE, "_blank", "noopener,noreferrer"); }}>{t("mobile:newApp.open")}</button>
      </div>
    </dialog>
  );
}
