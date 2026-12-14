import { LucideIcon } from "lucide-react";

export default function SidebarItem({
  Icon,
  active,
  label,
  collapsed,
  onClick,
  badgeCount = 0,
  routeId,
}: {
  Icon: LucideIcon;
  label: string;
  active: boolean;
  collapsed: boolean;
  onClick: () => void;
  badgeCount?: number;
  routeId?: string;
}) {
  return (
    <button
      data-sidebar-route={routeId}
      data-active={active}
      tabIndex={routeId ? 0 : undefined}
      title={label}
      aria-label={collapsed ? label : undefined}
      onClick={onClick}
      className={`lyceum-sidebar-item group relative flex h-12 w-full cursor-pointer items-center justify-start overflow-hidden px-4 ${
        active ? "bg-surface-muted" : ""
      }`}
    >
      {/* The icon never shrinks, so it stays put while the sidebar width animates. */}
      <Icon
        size={18}
        className={`shrink-0 group-hover:text-foreground ${active ? "text-foreground" : "text-foreground-muted"}`}
      />
      {/* The label is always mounted and only fades, so expanding/collapsing does not reflow the row. */}
      <span
        data-sidebar-label
        aria-hidden={collapsed}
        className={`ml-3 whitespace-nowrap transition-opacity duration-150 ease-out ${
          collapsed ? "pointer-events-none opacity-0" : "opacity-100 delay-75"
        } ${active ? "text-foreground" : "text-foreground-muted"}`}
      >
        {label}
      </span>
      {badgeCount > 0 && (
        <span
          className={`absolute inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground transition-[top,right] duration-200 ease-out ${
            collapsed ? "right-2 top-2" : "right-3 top-3.5"
          }`}
        >
          {badgeCount}
        </span>
      )}
    </button>
  );
}
