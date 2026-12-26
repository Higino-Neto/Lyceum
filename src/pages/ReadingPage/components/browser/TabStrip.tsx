import { forwardRef, useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Loader2, Plus, X } from "lucide-react";
import { useTabContext } from "../../../../contexts/TabContext";
import { findSplit } from "../../../../features/reader-tabs/model/tabsModel";
import { useTranslation } from "../../../../i18n";
import type { DocumentTab, SplitPair } from "../../../../types/DocumentTab";
import TabContextMenu from "./TabContextMenu";
import { tabIcon, tabTitle } from "./tabVisuals";
import { useTabFaviconUrl } from "./live/useTabFavicon";
import "./tabStrip.css";

interface TabStripProps {
  canDetach: boolean;
  onClosePanel?: () => void;
}

interface MenuState {
  tabId: string;
  x: number;
  y: number;
}

/**
 * Browser-style strip: the active tab (or split pair) shares the toolbar's
 * surface so it reads as one sheet with the page; inactive tabs sit on the
 * page background. No shadows, no boxed borders.
 */
const TabStrip = forwardRef<HTMLDivElement, TabStripProps>(function TabStrip({ canDetach, onClosePanel }, ref) {
  const { t } = useTranslation();
  const {
    tabs, activeTabId, splits, visibleTabIds,
    setActiveTab, removeTab, closeOtherTabs, openNewTab, splitTab, unsplitTab, detachTab,
  } = useTabContext();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const dismissMenu = useCallback(() => setMenu(null), []);
  const menuTab = menu ? tabs.find((tab) => tab.id === menu.tabId) : undefined;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Keep the active tab in view once tabs reach their minimum width.
  useEffect(() => {
    if (!activeTabId) return;
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-tab-id="${window.CSS.escape(activeTabId)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId, tabs.length]);

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={t("tabs:ariaLabels.strip")}
      className="flex h-10 min-w-0 items-end px-2"
      onDoubleClick={(event) => {
        if (event.target === event.currentTarget) openNewTab();
      }}
    >
      {/* Like a browser: every tab starts at the same width and all shrink
          together as more open; past the minimum width the row scrolls. */}
      <div
        ref={scrollRef}
        className="flex h-full min-w-0 flex-initial items-end gap-px overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onWheel={(event) => {
          if (event.deltaY !== 0 && !event.shiftKey) event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
      <SortableContext items={tabs.map((tab) => tab.id)} strategy={horizontalListSortingStrategy}>
        {tabs.map((tab, index) => {
          const pair = findSplit(splits, tab.id);
          const previous = tabs[index - 1];
          const isVisible = visibleTabIds.includes(tab.id);
          return (
            <SortableTab
              key={tab.id}
              tab={tab}
              pair={pair}
              isActive={tab.id === activeTabId}
              isVisible={isVisible}
              // A hairline only between two inactive, unpaired neighbours.
              showSeparator={Boolean(previous) && !isVisible && !visibleTabIds.includes(previous.id) && pair?.rightId !== tab.id}
              onActivate={() => setActiveTab(tab.id)}
              onClose={() => removeTab(tab.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ tabId: tab.id, x: event.clientX, y: event.clientY });
              }}
            />
          );
        })}
      </SortableContext>
      </div>

      <button
        type="button"
        onClick={() => openNewTab()}
        className="mb-1 ml-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
        title={t("tabs:ariaLabels.newTab")}
        aria-label={t("tabs:ariaLabels.newTab")}
      >
        <Plus size={17} />
      </button>
      <div className="h-full min-w-4 flex-1" onDoubleClick={() => openNewTab()} />
      {onClosePanel && (
        <button
          type="button"
          onClick={onClosePanel}
          className="mb-1 flex h-8 w-8 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          title={t("library:preview.close")}
          aria-label={t("library:preview.close")}
        >
          <X size={17} />
        </button>
      )}

      {menu && menuTab && (
        <TabContextMenu
          x={menu.x}
          y={menu.y}
          isSplit={Boolean(findSplit(splits, menuTab.id))}
          canSplit={tabs.length > 1}
          canDetach={canDetach && menuTab.kind === "book"}
          canCloseOthers={tabs.length > 1}
          onSplit={() => splitTab(menuTab.id, "right")}
          onUnsplit={() => unsplitTab(menuTab.id)}
          onDetach={() => void detachTab(menuTab.id)}
          onClose={() => removeTab(menuTab.id)}
          onCloseOthers={() => closeOtherTabs(menuTab.id)}
          onDismiss={dismissMenu}
        />
      )}
    </div>
  );
});

export default TabStrip;

interface SortableTabProps {
  tab: DocumentTab;
  pair: SplitPair | undefined;
  isActive: boolean;
  isVisible: boolean;
  showSeparator: boolean;
  onActivate: () => void;
  onClose: () => void;
  onContextMenu: (event: MouseEvent) => void;
}

function SortableTab({ tab, pair, isActive, isVisible, showSeparator, onActivate, onClose, onContextMenu }: SortableTabProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: tab.id });
  const title = tabTitle(tab, t("tabs:newTab"), t("notes:notebook.title"));
  // Moving a tab puts its element back in the page, which would play it again.
  const [growing, setGrowing] = useState(true);
  const side = pair ? (pair.leftId === tab.id ? "left" : "right") : null;

  return (
    <div
      ref={setNodeRef}
      data-tab-id={tab.id}
      onAnimationEnd={(event) => event.target === event.currentTarget && setGrowing(false)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={[
        // Same basis for every tab so they shrink evenly; the active tab keeps
        // room for its close button, like in browsers.
        `${growing ? "lx-tab " : ""}@container relative h-9 w-[240px] shrink grow-0 basis-[240px]`,
        isActive ? "min-w-[92px]" : "min-w-[48px]",
        isDragging ? "opacity-40" : "",
      ].join(" ")}
    >
      {showSeparator && <span aria-hidden className="absolute -left-px top-2.5 h-4 w-px bg-border" />}
      <div
        {...attributes}
        {...listeners}
        role="tab"
        aria-selected={isActive}
        tabIndex={isActive ? 0 : -1}
        title={tab.kind === "web" && tab.url ? `${title}\n${tab.url}` : title}
        onClick={onActivate}
        onAuxClick={(event) => {
          if (event.button === 1) {
            event.preventDefault();
            onClose();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") onActivate();
        }}
        onContextMenu={onContextMenu}
        className={[
          "group flex h-full w-full cursor-default select-none items-center gap-2.5 px-3.5 text-left outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-primary @max-[64px]:justify-center @max-[64px]:px-0",
          side === "left" ? "rounded-tl-md" : side === "right" ? "rounded-tr-md" : "rounded-t-md",
          isVisible
            ? "bg-surface text-foreground"
            : "text-foreground-muted hover:bg-surface-muted hover:text-foreground",
          isVisible && pair && !isActive ? "text-foreground-muted" : "",
        ].join(" ")}
      >
        {side === "right" && <span aria-hidden className="absolute left-0 top-2.5 h-4 w-px bg-border-strong" />}
        <TabGlyph tab={tab} active={isActive} />
        {/* Narrow tabs show only the icon; the active one keeps its close button. */}
        <span className={`min-w-0 flex-1 truncate text-[14px] ${isActive ? "@max-[104px]:hidden" : "@max-[64px]:hidden"}`}>{title}</span>
        <button
          type="button"
          tabIndex={-1}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className={[
            "ml-auto flex h-[22px] w-[22px] flex-shrink-0 items-center justify-center rounded-sm text-foreground-subtle transition-opacity hover:bg-surface-muted hover:text-foreground",
            // Narrow inactive tabs drop the close button (middle click still closes).
            isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100 @max-[96px]:hidden",
          ].join(" ")}
          title={t("tabs:ariaLabels.close")}
          aria-label={t("tabs:ariaLabels.close")}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

function TabGlyph({ tab, active }: { tab: DocumentTab; active: boolean }) {
  const favicon = useTabFaviconUrl(tab.id);
  if (tab.isLoading) {
    return <Loader2 size={15} className="flex-shrink-0 animate-spin text-foreground-subtle" />;
  }
  if (tab.kind === "web" && favicon) {
    return <img src={favicon} alt="" aria-hidden className="h-[15px] w-[15px] flex-shrink-0 rounded-[2px] object-contain" />;
  }
  const Icon = tabIcon(tab);
  return <Icon size={15} className={`flex-shrink-0 ${active ? "text-primary" : "text-foreground-subtle"}`} />;
}

/** Floating copy of a tab while it is dragged (flat, no shadow). */
export function TabDragPreview({ tab }: { tab: DocumentTab }) {
  const { t } = useTranslation();
  const Icon = tabIcon(tab);
  return (
    <div className="flex h-9 w-56 items-center gap-2.5 rounded-md border border-border-strong bg-surface px-3.5 text-foreground">
      <Icon size={15} className="flex-shrink-0 text-primary" />
      <span className="truncate text-[14px]">{tabTitle(tab, t("tabs:newTab"), t("notes:notebook.title"))}</span>
    </div>
  );
}
