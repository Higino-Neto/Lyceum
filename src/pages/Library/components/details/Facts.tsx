import type { ReactNode } from "react";

export interface Fact {
  label: string;
  value: ReactNode;
  /** The whole of a value that may be cut. */
  title?: string;
  /** Takes the whole line. */
  wide?: boolean;
}

/** Names and values side by side, in as many columns as the panel has room for. */
export default function Facts({ facts }: { facts: Array<Fact | false | null | undefined | "" | 0> }) {
  const shown = facts.filter((fact): fact is Fact => Boolean(fact));
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 @lg:grid-cols-3">
      {shown.map((fact) => (
        <div key={fact.label} className={`min-w-0 ${fact.wide ? "col-span-full" : ""}`}>
          <dt className="truncate text-xs text-foreground-subtle">{fact.label}</dt>
          <dd className={`mt-0.5 text-sm tabular-nums text-foreground ${fact.wide ? "break-words" : "truncate"}`} title={fact.title ?? (typeof fact.value === "string" ? fact.value : undefined)}>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}
