import type { ReactNode } from "react";

interface EmptyPromptProps {
  icon: ReactNode;
  title: string;
  /** What will be here and why it is worth it, in one line. */
  description: string;
  action?: { label: string; icon?: ReactNode; onClick: () => void };
  className?: string;
}

/** What a card shows before it holds anything: what it is for and the first step. */
export default function EmptyPrompt({ icon, title, description, action, className = "" }: EmptyPromptProps) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 px-4 py-6 text-center ${className}`}>
      <span className="grid h-10 w-10 place-items-center rounded-full bg-primary-muted text-primary" aria-hidden="true">{icon}</span>
      <div className="max-w-72 space-y-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs leading-5 text-foreground-muted">{description}</p>
      </div>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className="inline-flex h-8 cursor-pointer items-center gap-2 rounded bg-primary px-3 text-xs font-medium text-primary-foreground transition hover:bg-primary-hover"
        >
          {action.icon}
          {action.label}
        </button>
      )}
    </div>
  );
}
