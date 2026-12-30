import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Tip } from "./Tip";

interface WelcomePanelProps {
  icon: ReactNode;
  title: string;
  /** What stands out the most, above the actions. */
  main?: ReactNode;
  actions?: ReactNode;
  /** The path from here to the result, as one quiet line; details live in the tips. */
  steps?: Array<{ icon: ReactNode; title: string; body: string }>;
  footer?: ReactNode;
  className?: string;
}

/** What a screen shows before it holds anything: what it does, the first action and the steps. */
export default function WelcomePanel({ icon, title, main, actions, steps = [], footer, className = "" }: WelcomePanelProps) {
  return (
    <section className={`flex flex-col items-center rounded-md border border-border bg-surface px-6 py-10 text-center ${className}`}>
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-muted text-primary">{icon}</span>
      <h2 className="mt-4 text-xl font-semibold text-foreground">{title}</h2>
      {main}
      {actions && <div className="mt-6 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
      {steps.length > 0 && (
        <ol className="mt-8 flex flex-wrap items-center justify-center gap-2 text-sm text-foreground-muted">
          {steps.map((step, index) => (
            <li key={step.title} className="flex items-center gap-2">
              {index > 0 && <ChevronRight size={14} className="text-foreground-subtle" aria-hidden="true" />}
              <Tip content={step.body}>
                <span tabIndex={0} className="inline-flex items-center gap-2 rounded-md px-2 py-1 outline-none focus-visible:ring-1 focus-visible:ring-focus-ring">
                  <span className="text-foreground-subtle">{step.icon}</span>
                  {step.title}
                </span>
              </Tip>
            </li>
          ))}
        </ol>
      )}
      {footer}
    </section>
  );
}

export function WelcomeAction({ icon, children, onClick, primary = false, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-md text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
        primary
          ? "bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary-hover"
          : "border border-border-strong px-4 font-medium text-foreground hover:bg-surface-muted"
      }`}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

/** Small format badges under the steps. */
export function WelcomeFormats({ label, formats }: { label: string; formats: string[] }) {
  return (
    <ul className="mt-5 flex flex-wrap justify-center gap-1.5" aria-label={label}>
      {formats.map((format) => (
        <li key={format} className="rounded-sm bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-semibold tracking-wide text-foreground-subtle">{format}</li>
      ))}
    </ul>
  );
}
