import { AlertCircle, Check, X } from "lucide-react";
import { useTranslation } from "../../i18n";
import { currentRoute } from "../navigation/router";
import { useMobileApp } from "./appContext";

/** Compact progress card for files being added; finished rows fade out on their own. */
export function ImportProgress() {
  const { t } = useTranslation();
  const { importer, router } = useMobileApp();
  const jobs = importer.jobs;
  if (!jobs.length || currentRoute(router).name === "reader") return null;
  const tabs = currentRoute(router).name === "tabs";
  return (
    <aside className="fixed inset-x-3 z-40 rounded-2xl border border-border bg-surface p-2 shadow-[0_4px_14px_var(--shadow)]" style={{ bottom: tabs ? "calc(var(--m-tabbar) + 10px + env(safe-area-inset-bottom))" : "calc(12px + env(safe-area-inset-bottom))" }} aria-label={t("mobile:m3.import.title")} data-testid="import-progress">
      <div className="max-h-48 overflow-y-auto">
        {jobs.map((job) => (
          <div key={job.id} className="flex items-center gap-3 px-2 py-2">
            <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-surface-muted">
              {job.status === "done" || job.status === "duplicate" ? <Check size={16} className="text-primary" /> : job.status === "error" ? <AlertCircle size={16} className="text-destructive" /> : <span className="m-num text-[11px] font-semibold text-foreground-muted">{job.progress}%</span>}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{job.name}</p>
              {job.status === "running" ? (
                <div className="m-progress mt-1.5"><span style={{ transform: `scaleX(${job.progress / 100})` }} /></div>
              ) : (
                <p className={`text-xs ${job.status === "error" ? "text-destructive" : "text-foreground-muted"}`}>{job.message ?? t("mobile:m3.import.added")}</p>
              )}
            </div>
            {job.status === "running" ? (
              <button type="button" className="m-icon-btn" aria-label={t("mobile:m3.actions.cancel")} onClick={() => importer.cancel(job.id)}><X size={18} /></button>
            ) : job.status === "error" ? (
              <button type="button" className="m-icon-btn" aria-label={t("mobile:m3.actions.dismiss")} onClick={importer.clearFinished}><X size={18} /></button>
            ) : null}
          </div>
        ))}
      </div>
    </aside>
  );
}
