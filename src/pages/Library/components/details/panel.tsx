import type { ReactNode } from "react";
import { PanelRightClose } from "lucide-react";
import { useTranslation } from "../../../../i18n";

export const TOOL = "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";
export const ACTION = "flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-sm bg-surface-muted text-foreground transition-colors hover:bg-border-strong disabled:cursor-not-allowed disabled:opacity-50";

interface DetailsPanelProps {
  /** At the left of the top line: a title, or the formats of the book. */
  heading: ReactNode;
  tools?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/** Frame of the details panel, the same for a book, many books and a folder. */
export default function DetailsPanel({ heading, tools, onClose, children }: DetailsPanelProps) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full w-full min-w-0 flex-col bg-surface">
      <header className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border pl-4 pr-2">
        <div className="flex h-full min-w-0 flex-1 items-center">{heading}</div>
        {tools}
        <button type="button" onClick={onClose} title={`${t("library:page.closeDetails")} (Alt+P)`} aria-label={t("library:page.closeDetails")} className={TOOL}>
          <PanelRightClose size={16} />
        </button>
      </header>
      <div className="@container min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <div className="space-y-4 p-4">{children}</div>
      </div>
    </div>
  );
}

export const PanelTitle = ({ children }: { children: ReactNode }) => (
  <h2 className="truncate text-sm font-medium text-foreground">{children}</h2>
);

interface Share { key: string; label: string; count: number; detail?: string; onSelect?: () => void }

/** How a group of books divides itself: a bar for each part, with its count. */
export function Shares({ title, shares }: { title: string; shares: Share[] }) {
  const most = Math.max(1, ...shares.map((share) => share.count));
  if (shares.length === 0) return null;
  return (
    <section className="border-t border-border pt-4">
      <h3 className="mb-2 text-xs text-foreground-subtle">{title}</h3>
      <ul className="space-y-1">
        {shares.map((share) => {
          const Row = share.onSelect ? "button" : "div";
          return (
            <li key={share.key}>
              <Row
                {...(share.onSelect ? { type: "button" as const, onClick: share.onSelect } : {})}
                title={share.detail}
                className={`relative flex h-7 w-full items-center justify-between gap-3 overflow-hidden rounded-sm px-2 text-left text-xs text-foreground ${share.onSelect ? "cursor-pointer hover:bg-surface-muted" : ""}`}
              >
                <span aria-hidden className="absolute inset-y-0 left-0 rounded-sm bg-surface-muted" style={{ width: `${(share.count / most) * 100}%` }} />
                <span className="relative truncate">{share.label}</span>
                <span className="relative shrink-0 tabular-nums text-foreground-muted">{share.count}</span>
              </Row>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
