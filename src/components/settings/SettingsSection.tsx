import type { ReactNode } from "react";
import { InfoHint } from "../ui/Tip";

export function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <section className="border-b border-border/80 py-6 first:pt-0 last:border-b-0 last:pb-0">
      <div className="mb-3">
        <h3 className="flex items-center gap-1.5 text-base font-semibold text-foreground">
          {title}
          {description && <InfoHint text={description} />}
        </h3>
      </div>
      {children}
    </section>
  );
}
