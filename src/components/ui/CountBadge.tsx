/** How many things wait behind a button or a tab. Nothing when there are none. */
export function CountBadge({ count, className = "" }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground ${className}`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
