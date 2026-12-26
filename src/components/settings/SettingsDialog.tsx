import { CountBadge } from "../ui/CountBadge";
import { useUpdateWaiting } from "../../hooks/useUpdateWaiting";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { BookOpen, DatabaseBackup, Download, Keyboard, Library, Palette, Plug, SlidersHorizontal, TabletSmartphone, UserCircle, Users, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { usePendingFriendRequestCount } from "../../hooks/useFriends";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import DevicesSettingsPanel from "./DevicesSettingsPanel";
import FriendsSettingsPanel from "./FriendsSettingsPanel";
import {
  AccountSettingsPanel,
  AppearanceSettingsPanel,
  DictionarySettingsPanel,
  GeneralSettingsPanel,
  LibrarySettingsPanel,
  BackupSettingsPanel,
  HotkeysSettingsPanel,
  UpdatesSettingsPanel,
  PluginsSettingsPanel,
} from "./SettingsPanels";
import AnimatedModal from "../ui/AnimatedModal";
import Select from "../ui/Select";
import { useTranslation } from "../../i18n";
import { resolveSettingsTabId, SETTINGS_GROUPS, SETTINGS_TAB_ID_LIST, type SettingsTabId } from "./settingsTabs";

export type { SettingsTabId };

interface SettingsTab {
  id: SettingsTabId;
  icon: LucideIcon;
  panel: ReactNode;
  badgeCount?: number;
}

interface SettingsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SettingsTabId;
  initialFriendId?: string | null;
}

export default function SettingsDialog({
  isOpen,
  onClose,
  initialTab,
  initialFriendId = null,
}: SettingsDialogProps) {
  const { t } = useTranslation();
  const osReducedMotion = useReducedMotion();
  const reduceMotion = osReducedMotion ||
    (typeof document !== "undefined" && document.documentElement.dataset.reducedEffects === "true");
  const [storedActiveTab, setStoredActiveTab] = useLocalStorage<SettingsTabId>(
    "settings_active_tab",
    "general",
  );
  const [activeTab, setActiveTabState] = useState<SettingsTabId>(() =>
    resolveSettingsTabId(initialTab) ?? resolveSettingsTabId(storedActiveTab) ?? "general",
  );
  const { data: pendingFriendRequests = 0 } =
    usePendingFriendRequestCount(isOpen);

  const updateWaiting = useUpdateWaiting();
  const setActiveTab = (tab: SettingsTabId) => {
    setActiveTabState(tab);
    setStoredActiveTab(tab);
  };

  // Read the remembered tab only when the dialog opens, not on every tab change.
  const storedActiveTabRef = useRef(storedActiveTab);
  storedActiveTabRef.current = storedActiveTab;

  useEffect(() => {
    if (!isOpen) return;

    const nextTab = resolveSettingsTabId(initialTab) ?? resolveSettingsTabId(storedActiveTabRef.current) ?? "general";
    setActiveTabState(nextTab);
    setStoredActiveTab(nextTab);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [initialTab, isOpen, onClose, setStoredActiveTab]);

  const tabs = useMemo<SettingsTab[]>(
    () => ([
      {
        id: "general",
        icon: SlidersHorizontal,
        panel: <GeneralSettingsPanel />,
      },
      {
        id: "hotkeys",
        icon: Keyboard,
        panel: <HotkeysSettingsPanel />,
      },
      {
        id: "backup",
        icon: DatabaseBackup,
        panel: <BackupSettingsPanel />,
      },
      {
        id: "plugins",
        icon: Plug,
        panel: <PluginsSettingsPanel />,
      },
      {
        id: "library",
        icon: Library,
        panel: <LibrarySettingsPanel />,
      },
      {
        id: "devices",
        icon: TabletSmartphone,
        panel: <DevicesSettingsPanel />,
      },
      {
        id: "updates",
        icon: Download,
        badgeCount: updateWaiting ? 1 : 0,
        panel: <UpdatesSettingsPanel />,
      },
      {
        id: "account",
        icon: UserCircle,
        panel: <AccountSettingsPanel onRequestClose={onClose} />,
      },
      {
        id: "friends",
        icon: Users,
        badgeCount: pendingFriendRequests,
        panel: <FriendsSettingsPanel focusedFriendId={initialFriendId} />,
      },
      {
        id: "appearance",
        icon: Palette,
        panel: <AppearanceSettingsPanel />,
      },
      {
        id: "dictionaries",
        icon: BookOpen,
        panel: <DictionarySettingsPanel />,
      },
    ] satisfies SettingsTab[]).sort((a, b) => SETTINGS_TAB_ID_LIST.indexOf(a.id) - SETTINGS_TAB_ID_LIST.indexOf(b.id)),
    [initialFriendId, onClose, pendingFriendRequests, updateWaiting],
  );

  const tabLabel = (tab: SettingsTab) => t(`settings:tabs.${tab.id}.label`);
  const tabDescription = (tab: SettingsTab) =>
    t(`settings:tabs.${tab.id}.description`);

  const activeSettingsTab = tabs.find((tab) => tab.id === activeTab) || tabs[0];

  return (
    <AnimatedModal
      open={isOpen}
      ariaLabelledBy="settings-title"
      onBackdropClick={onClose}
      backdropClassName="z-[90] px-4 py-6"
      className="flex h-[min(760px,calc(100vh-48px))] w-full max-w-5xl overflow-hidden rounded border border-border-strong bg-surface text-foreground shadow-2xl shadow-shadow"
    >
        <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-background/80 p-3 sm:flex">
          <div className="mb-4 flex h-10 items-center gap-2 px-2">
            <SlidersHorizontal size={18} className="text-foreground-muted" />
            <h2 className="text-base font-semibold">
              {t("settings:title")}
            </h2>
          </div>

          <nav className="space-y-4 overflow-y-auto">
            {SETTINGS_GROUPS.map((group) => (
              <div key={group.id}>
                <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-foreground-subtle">
                  {t(`settings:groups.${group.id}`)}
                </p>
                <div className="space-y-0.5">
                  {group.tabs.map((tabId) => {
                    const tab = tabs.find((candidate) => candidate.id === tabId);
                    if (!tab) return null;
                    const Icon = tab.icon;
                    const isActive = activeTab === tab.id;

                    return (
                      <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id)}
                        aria-current={isActive ? "page" : undefined}
                        className={`flex w-full items-center gap-3 rounded px-3 py-1.5 text-left text-sm transition ${
                          isActive
                            ? "bg-surface-muted text-foreground"
                            : "text-foreground-muted hover:bg-surface hover:text-foreground"
                        }`}
                      >
                        <Icon size={16} />
                        <span>{tabLabel(tab)}</span>
                        <CountBadge count={tab.badgeCount ?? 0} className="ml-auto" />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col bg-surface">
          <header className="flex min-h-14 items-center justify-between border-b border-border px-4 sm:px-6">
            <div className="min-w-0">
              <h2 id="settings-title" className="truncate text-base font-semibold text-foreground">
                {t("settings:title")}
              </h2>
              <p className="hidden text-xs text-foreground-subtle sm:block">
                {tabDescription(activeSettingsTab)}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Select value={activeTab} onChange={(value) => setActiveTab(value as SettingsTabId)} className="h-9 min-w-[150px] text-sm sm:hidden" ariaLabel={t("settings:selectTab")} items={tabs.map((tab) => ({ value: tab.id, label: tab.badgeCount ? `${tabLabel(tab)} (${tab.badgeCount})` : tabLabel(tab) }))} />

              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded text-foreground-muted transition hover:bg-surface-muted hover:text-foreground"
                title={t("settings:close")}
                aria-label={t("settings:closeLabel")}
              >
                <X size={17} />
              </button>
            </div>
          </header>

          <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-7">
            <div className="mx-auto max-w-3xl">
              <div className="mb-6">
                <h1 className="text-2xl font-semibold tracking-normal text-foreground">
                  {tabLabel(activeSettingsTab)}
                </h1>
                <p className="mt-1 text-sm text-foreground-subtle sm:hidden">
                  {tabDescription(activeSettingsTab)}
                </p>
              </div>

              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={activeSettingsTab.id}
                  initial={reduceMotion ? false : { opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -6 }}
                  transition={{ duration: reduceMotion ? 0 : 0.14, ease: "easeOut" }}
                >
                  {activeSettingsTab.panel}
                </motion.div>
              </AnimatePresence>
            </div>
          </main>
        </div>
    </AnimatedModal>
  );
}
