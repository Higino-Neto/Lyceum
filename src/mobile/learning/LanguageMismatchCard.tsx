import { Languages } from "lucide-react";
import { useState } from "react";
import { getActiveLocale, useTranslation } from "../../i18n";
import type { LearningSession } from "../../pages/ReadingPage/components/lyceum-reader/useLearningSession";

function languageName(code: string) {
  try {
    return new Intl.DisplayNames([getActiveLocale()], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Saved words exist under another language than the one this book is read
 * as. An opaque card at the bottom (never over the text header) offers the
 * two likely fixes: read the book as that language, or keep the current one.
 */
export function LanguageMismatchCard({ session, onReadAs }: { session: LearningSession; onReadAs: (language: string) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const bucket = session.strayBuckets[0];
  if (!bucket || !session.document) return null;
  const from = languageName(bucket.language);
  const current = languageName(session.document.language);
  return (
    <div className="fixed inset-x-3 z-30 rounded-2xl border border-border bg-surface p-4 text-foreground shadow-[0_4px_16px_var(--shadow)]" style={{ bottom: "calc(16px + env(safe-area-inset-bottom))" }} role="dialog" aria-labelledby="language-mismatch-title" data-testid="language-mismatch">
      <div className="flex gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-primary-muted text-primary"><Languages size={19} /></span>
        <div className="min-w-0">
          <p id="language-mismatch-title" className="text-[15px] font-semibold leading-5">{t("mobile:m3.mismatch.title", { count: bucket.count, language: from })}</p>
          <p className="mt-1 text-[13px] leading-5 text-foreground-muted">{t("mobile:m3.mismatch.body", { overlap: bucket.overlap, current })}</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="min-h-11 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground" onClick={() => { onReadAs(bucket.language); session.dismissStrayBucket(bucket); }}>{t("mobile:m3.mismatch.readAs", { language: from })}</button>
        <button type="button" className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold text-foreground" onClick={() => session.dismissStrayBucket(bucket)}>{t("mobile:m3.mismatch.keep", { language: current })}</button>
      </div>
      <button type="button" disabled={busy} className="mt-1 min-h-10 w-full rounded-xl text-sm font-medium text-primary disabled:opacity-60" onClick={async () => { setBusy(true); await session.mergeStrayBucket(bucket); setBusy(false); }}>
        {t("mobile:m3.mismatch.move", { language: current })}
      </button>
    </div>
  );
}
