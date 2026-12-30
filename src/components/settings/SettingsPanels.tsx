import { SettingsSection } from "./SettingsSection";
import MetadataSettings from "./MetadataSettings";
import { useEngineFormats } from "../../features/conversion/converterEngine";
import { useAvailableBetaFeatures, useHasPageReader } from "../../features/feature-flags/betaFeatures";
import { PERFORMANCE_MODES } from "../../lib/performanceProfile";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Camera,
  Check,
  Download,
  Lock,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  User,
  UserCircle,
  LogIn,
  Keyboard,
  DatabaseBackup,
  Sparkles,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  getUserProfile,
  updateProfileNickname,
  updateUserProfile,
} from "../../api/database";
import Skeleton from "../Skeleton";
import { useDictionary } from "../../hooks/useDictionary";
import { ShortcutList } from "../ShortcutSheet";
import Select from "../ui/Select";
import { openWhatsNew } from "../../features/whats-new/whatsNewEvents";
import { supabase } from "../../lib/supabase";
import {
  MIN_PASSWORD_LENGTH,
  updateAccountPassword,
  validatePasswordStrength,
} from "../../utils/auth";
import { useAuth } from "../../contexts/AuthContext";
import {
  ACCENT_COLORS,
  useAppSettings,
} from "../../contexts/AppSettingsContext";
import type { AppTheme } from "../../contexts/AppSettingsContext";
import ConfirmDialog from "../ConfirmDialog";
import { VocabularyBackupSection } from "../../features/language-learning/VocabularyBackupSection";
import {
  getDefaultHotkeyBindings,
  getEnabledNavigationRoutes,
  getRouteLabel,
} from "../../navigation/routes";
import { LanguageSwitcher, translate, useLanguage, useTranslation } from "../../i18n";
import type { TranslationKey } from "../../i18n";
import { InfoHint, Keys } from "../ui/Tip";
import { SourceUpdate, UpdateLog } from "./UpdateBuild";

type DesktopUpdateStatus =
  | "idle"
  | "disabled"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "building"
  | "authorizing"
  | "installing"
  | "installed"
  | "error";

const UPDATE_ERROR_KEYS = {
  offline: "settings:updates.errors.offline",
  "check-failed": "settings:updates.errors.checkFailed",
  "download-failed": "settings:updates.errors.downloadFailed",
  legacy: "settings:updates.errors.legacy",
  "install-cancelled": "settings:updates.errors.installCancelled",
  "install-not-authorized": "settings:updates.errors.installNotAuthorized",
  "install-no-pkexec": "settings:updates.errors.installNoPkexec",
  "install-no-package-manager": "settings:updates.errors.installNoPackageManager",
  "install-failed": "settings:updates.errors.installFailed",
  "source-invalid": "settings:updates.source.invalid",
  "source-no-tools": "settings:updates.source.problems.no-tools",
  "source-no-packager": "settings:updates.source.problems.no-packager",
  "source-no-space": "settings:updates.source.problems.no-space",
  "source-dev-server": "settings:updates.source.problems.dev-server",
  "source-cancelled": "settings:updates.source.failed",
  "source-failed": "settings:updates.source.failed",
} as const;

interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  currentVersion: string;
  source: "github" | "flathub" | "snap" | "microsoft-store";
  canCheck: boolean;
  canInstall: boolean;
  updateAvailable: boolean;
  canBuild?: boolean;
  checkedAt?: string;
  downloadedAt?: string;
  updateInfo?: {
    version?: string;
    releaseName?: string;
    releaseDate?: string;
    releaseNotes?: string | null;
  };
  progress?: {
    percent: number;
    bytesPerSecond: number;
    transferred: number;
    total: number;
  };
  errorCode?: keyof typeof UPDATE_ERROR_KEYS;
  manualCommand?: string;
}

const DEFAULT_UPDATE_STATE: DesktopUpdateState = {
  status: "idle",
  currentVersion: "0.0.0",
  source: "github",
  canCheck: false,
  canInstall: false,
  updateAvailable: false,
};

interface UserMetadata {
  full_name?: string;
  avatar_url?: string;
}

async function fetchCurrentUser(): Promise<{
  id: string;
  email: string;
  metadata: UserMetadata;
  name?: string;
  nickname?: string | null;
  level?: number;
  avatar_url?: string;
}> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) throw new Error(translate("settings:account.errors.notAuthenticated"));

  const profile = await getUserProfile();

  return {
    id: user.id,
    email: user.email || "",
    metadata: (user.user_metadata as UserMetadata) || {},
    name: profile?.name || "",
    nickname: profile?.nickname || "",
    level: 1,
    avatar_url: profile?.avatar_url || "",
  };
}

async function updateUserMetadata(metadata: UserMetadata) {
  const { data, error } = await supabase.auth.updateUser({
    data: metadata,
  });

  if (error) throw error;
  if (!data?.user) throw new Error(translate("settings:account.errors.updateFailed"));

  await updateUserProfile(metadata.full_name, metadata.avatar_url);

  return data.user;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-foreground-subtle">
      {children}
    </label>
  );
}

function inputClasses(disabled = false) {
  return [
    "w-full rounded border px-3 py-2 text-sm transition",
    disabled
      ? "border-border bg-surface/70 text-foreground-subtle"
      : "border-border-strong bg-background/60 text-foreground placeholder:text-input-placeholder focus:border-primary",
  ].join(" ");
}

function PrimaryButton({
  children,
  disabled,
  type = "button",
}: {
  children: ReactNode;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      className="inline-flex h-9 items-center gap-2 rounded bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function DangerButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 items-center gap-2 rounded border border-destructive/30 bg-destructive-muted px-4 text-sm font-medium text-destructive transition hover:border-destructive/50 hover:bg-destructive-muted hover:text-destructive"
    >
      {children}
    </button>
  );
}

function formatBytes(bytes?: number) {
  if (!bytes || bytes <= 0) return "0 MB";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatUpdateDate(value: string | undefined, locale: string) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
}

const STORE_NAMES: Record<Exclude<DesktopUpdateState["source"], "github">, string> = {
  flathub: "Flathub",
  snap: "Snap Store",
  "microsoft-store": "Microsoft Store",
};

const UPDATE_STATUS_LABEL_KEYS: Record<
  DesktopUpdateStatus,
  TranslationKey
> = {
  idle: "settings:updates.status.idle",
  disabled: "settings:updates.status.disabled",
  checking: "settings:updates.status.checking",
  available: "settings:updates.status.available",
  "not-available": "settings:updates.status.notAvailable",
  downloading: "settings:updates.status.downloading",
  downloaded: "settings:updates.status.downloaded",
  building: "settings:updates.status.building",
  authorizing: "settings:updates.status.authorizing",
  installing: "settings:updates.status.installing",
  installed: "settings:updates.status.installed",
  error: "settings:updates.status.error",
};

const THEME_ICONS = {
  light: Sun,
  dark: Moon,
  system: Monitor,
} as const;

const THEME_IDS: AppTheme[] = ["light", "dark", "system"];

export function AppearanceSettingsPanel() {
  const { settings, effectiveTheme, setTheme, setAccentColor } =
    useAppSettings();
  const { t } = useTranslation();

  return (
    <div>
      <SettingsSection
        title={t("settings:appearance.theme.title")}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {THEME_IDS.map((themeId) => {
            const Icon = THEME_ICONS[themeId];
            const option = {
              label: t(`settings:appearance.themeOptions.${themeId}.label`),
            };
            const isSelected = settings.theme === themeId;

            return (
              <button
                key={themeId}
                type="button"
                onClick={() => setTheme(themeId)}
                className={`rounded border p-4 text-left transition ${
                  isSelected
                    ? "border-primary bg-primary-muted"
                    : "border-border bg-surface-muted/40 hover:border-border-strong hover:bg-surface-muted"
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <Icon
                    size={18}
                    className={isSelected ? "text-primary" : "text-foreground-subtle"}
                  />
                  {isSelected && <Check size={16} className="text-primary" />}
                </div>
                <p className="text-sm font-medium text-foreground">
                  {option.label}
                </p>
              </button>
            );
          })}
        </div>

        {settings.theme === "system" && (
          <p className="mt-3 text-xs text-foreground-subtle">
            {t("settings:appearance.activeTheme", {
              theme: t(
                effectiveTheme === "light"
                  ? "settings:appearance.lightThemeName"
                  : "settings:appearance.darkThemeName",
              ),
            })}
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        title={t("settings:appearance.accent.title")}
        description={t("settings:appearance.accent.description")}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ACCENT_COLORS.map((color) => {
            const isSelected = settings.accentColor === color.id;

            return (
              <button
                key={color.id}
                type="button"
                onClick={() => setAccentColor(color.id)}
                className={`flex items-center justify-between gap-3 rounded border px-3 py-3 text-left transition ${
                  isSelected
                    ? "border-primary bg-primary-muted"
                    : "border-border bg-surface-muted/40 hover:border-border-strong hover:bg-surface-muted"
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span
                    className="h-6 w-6 shrink-0 rounded-full border border-border-strong"
                    style={{ backgroundColor: color.swatch }}
                  />
                  <span className="truncate text-sm font-medium text-foreground">
                    {t(`settings:appearance.accent.colors.${color.id}`)}
                  </span>
                </span>
                {isSelected && <Check size={16} className="text-primary" />}
              </button>
            );
          })}
        </div>

        <div className="mt-5 rounded border border-border bg-surface-muted/40 p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
            <Palette size={16} className="text-primary" />
            {t("settings:appearance.accent.preview")}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button className="inline-flex h-9 items-center rounded bg-primary px-4 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover">
              {t("settings:appearance.accent.primaryButton")}
            </button>
            <span className="rounded border border-primary-border bg-primary-muted px-3 py-1.5 text-sm text-primary">
              {t("settings:appearance.accent.activeState")}
            </span>
            <span className="text-sm text-primary">
              {t("settings:appearance.accent.highlightedLink")}
            </span>
          </div>
        </div>
      </SettingsSection>
      <ZoomSettingsSection />
      <MotionSettingsSection />
    </div>
  );
}

export function AccountSettingsPanel({
  onRequestClose,
}: {
  onRequestClose?: () => void;
}) {
  const navigate = useNavigate();
  const { signOut, user: signedIn } = useAuth();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [avatarPreview, setAvatarPreview] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  const { data: user, isLoading } = useQuery({
    queryKey: ["currentUser"],
    queryFn: fetchCurrentUser,
    enabled: Boolean(signedIn),
  });

  useEffect(() => {
    if (user) {
      setName(user.name || "");
      setNickname(user.nickname || "");
      setAvatarUrl(user.avatar_url || "");
    }
  }, [user]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
    if (!allowedTypes.has(file.type)) {
      toast.error(t("settings:account.invalidImageType"));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error(t("settings:account.imageTooLarge"));
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setAvatarPreview(reader.result as string);
    };
    reader.readAsDataURL(file);

    try {
      setIsUploading(true);
      const fileExt = file.name.split(".").pop();
      const fileName = `${crypto.randomUUID()}.${fileExt}`;
      const filePath = `${user?.id || "anonymous"}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from("avatars").getPublicUrl(filePath);

      setAvatarUrl(data.publicUrl);
    } catch (error) {
      console.error("Error uploading file:", error);
      toast.error(t("settings:account.uploadFailed"));
    } finally {
      setIsUploading(false);
    }
  };

  const accountMutation = useMutation({
    mutationFn: async () => {
      await updateUserMetadata({ full_name: name, avatar_url: avatarUrl });

      const nextNickname = nickname.trim().replace(/^@/, "").toLowerCase();
      if (nextNickname && nextNickname !== user?.nickname) {
        await updateProfileNickname(nextNickname);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["currentUser"] });
      queryClient.invalidateQueries({ queryKey: ["userProfile"] });
      queryClient.invalidateQueries({ queryKey: ["ranking"] });
      toast.success(t("settings:account.updated"));
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const passwordMutation = useMutation({
    mutationFn: () => updateAccountPassword(newPassword),
    onSuccess: () => {
      toast.success(t("settings:account.passwordUpdated"));
      setNewPassword("");
      setConfirmPassword("");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const handleNameSubmit = (e: FormEvent) => {
    e.preventDefault();
    accountMutation.mutate();
  };

  const handlePasswordSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error(t("settings:account.passwordsDoNotMatch"));
      return;
    }

    const passwordError = validatePasswordStrength(newPassword);
    if (passwordError) {
      toast.error(t(passwordError.key, passwordError.values));
      return;
    }
    passwordMutation.mutate();
  };

  const handleSignOut = async () => {
    await signOut();
    onRequestClose?.();
    navigate("/signin");
  };

  if (!signedIn) {
    return (
      <div className="flex flex-col items-center gap-4 py-16">
        <UserCircle size={48} strokeWidth={1.25} className="text-foreground-subtle" aria-hidden />
        <button
          type="button"
          onClick={() => { onRequestClose?.(); navigate("/signin"); }}
          className="inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-sm bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <LogIn size={16} />
          {t("navigation:sidebar.signIn")}
        </button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div>
      <SettingsSection
        title={t("settings:account.personal.title")}
      >
        <form onSubmit={handleNameSubmit} className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-[104px_1fr]">
            <div className="relative h-24 w-24">
              <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-border-strong bg-surface">
                {avatarPreview || avatarUrl ? (
                  <img
                    src={avatarPreview || avatarUrl}
                    alt={t("settings:account.avatarAlt")}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <User size={38} className="text-foreground-subtle" />
                )}
              </div>
              <button
                type="button"
                title={t("settings:account.changeAvatar")}
                aria-label={t("settings:account.changeAvatar")}
                onClick={() => fileInputRef.current?.click()}
                className="absolute bottom-0 right-0 inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-strong bg-surface-muted text-foreground transition hover:bg-border-strong hover:text-foreground disabled:opacity-50"
                disabled={isUploading}
              >
                <Camera size={15} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            <div className="space-y-4">
              <div>
                <FieldLabel>{t("settings:account.name")}</FieldLabel>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputClasses()}
                />
              </div>
              <div>
                <FieldLabel>{t("settings:account.email")}</FieldLabel>
                <input
                  type="email"
                  value={user?.email || ""}
                  disabled
                  className={inputClasses(true)}
                />
              </div>
              <div>
                <FieldLabel>
                  <span className="inline-flex items-center gap-1">
                    {t("settings:account.nickname")}
                    <InfoHint text={t("settings:account.nicknameHint")} />
                  </span>
                </FieldLabel>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-2 text-sm text-foreground-subtle">
                    @
                  </span>
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    className={`${inputClasses()} pl-7`}
                    placeholder={t("settings:account.nicknamePlaceholder")}
                  />
                </div>
              </div>
            </div>
          </div>

          <PrimaryButton type="submit" disabled={accountMutation.isPending}>
            <Save size={16} />
            {accountMutation.isPending
              ? t("settings:account.saving")
              : t("settings:account.saveAccount")}
          </PrimaryButton>
        </form>
      </SettingsSection>

      <SettingsSection
        title={t("settings:account.security.title")}
      >
        <form onSubmit={handlePasswordSubmit} className="max-w-xl space-y-4">
          <div>
            <FieldLabel>{t("settings:account.newPassword")}</FieldLabel>
            <input
              type="password"
              minLength={MIN_PASSWORD_LENGTH}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClasses()}
            />
          </div>
          <div>
            <FieldLabel>{t("settings:account.confirmPassword")}</FieldLabel>
            <input
              type="password"
              minLength={MIN_PASSWORD_LENGTH}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputClasses()}
            />
          </div>
          <PrimaryButton type="submit" disabled={passwordMutation.isPending}>
            <Lock size={16} />
            {passwordMutation.isPending
              ? t("settings:account.changing")
              : t("settings:account.changePassword")}
          </PrimaryButton>
        </form>
      </SettingsSection>

      <SettingsSection
        title={t("settings:account.session.title")}
      >
        <DangerButton onClick={() => setConfirmSignOut(true)}>
          {t("settings:account.signOut")}
        </DangerButton>
        <ConfirmDialog
          isOpen={confirmSignOut}
          title={t("settings:account.signOutConfirmTitle")}
          message={t("settings:account.signOutConfirmMessage")}
          confirmLabel={t("settings:account.signOutConfirmLabel")}
          onConfirm={() => void handleSignOut()}
          onCancel={() => setConfirmSignOut(false)}
          isDanger
        />
      </SettingsSection>
    </div>
  );
}

export function GeneralSettingsPanel() {
  const {
    settings,
    setAutoHideEnabled,
    setAutoHideOverlay,
    setBookReader,
    setConverter,
  } = useAppSettings();
  const hasPageReader = useHasPageReader() === true;
  const hasNextConverter = useEngineFormats() !== null;
  const { t } = useTranslation();

  return (
    <div>
      <SettingsSection
        title={t("settings:language.title")}
      >
        <LanguageSwitcher />
      </SettingsSection>
      <SettingsSection
        title={t("settings:general.interface.title")}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="flex items-center gap-1 text-sm font-medium text-foreground">
                {t("settings:general.autoHide.title")}
                <InfoHint text={t("settings:general.autoHide.description")} />
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAutoHideEnabled(!settings.autoHideEnabled)}
              className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                settings.autoHideEnabled ? "bg-primary" : "bg-border-strong"
              }`}
            >
              <span
                className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
                  settings.autoHideEnabled ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {settings.autoHideEnabled && (
            <div className="flex items-center justify-between pl-4 border-l-2 border-border">
              <div>
                <p className="flex items-center gap-1 text-sm font-medium text-foreground">
                  {t("settings:general.overlayMode.title")}
                  <InfoHint text={t("settings:general.overlayMode.description")} />
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAutoHideOverlay(!settings.autoHideOverlay)}
                className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${
                  settings.autoHideOverlay ? "bg-primary" : "bg-border-strong"
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
                    settings.autoHideOverlay ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      </SettingsSection>
      {hasPageReader && (
        <SettingsSection title={t("settings:bookReader.title")} description={t("settings:bookReader.hint")}>
          <div role="radiogroup" aria-label={t("settings:bookReader.title")} className="inline-flex flex-wrap rounded border border-border-strong bg-surface p-0.5">
            {(["pages", "epub"] as const).map((reader) => (
              <button
                key={reader}
                type="button"
                role="radio"
                aria-checked={settings.bookReader === reader}
                onClick={() => setBookReader(reader)}
                className={`h-7 whitespace-nowrap rounded-sm px-3 text-sm transition-colors ${
                  settings.bookReader === reader
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                {t(`settings:bookReader.${reader}`)}
              </button>
            ))}
          </div>
        </SettingsSection>
      )}
      {hasNextConverter && (
        <SettingsSection title={t("settings:converter.title")} description={t("settings:converter.hint")}>
          <div role="radiogroup" aria-label={t("settings:converter.title")} className="inline-flex flex-wrap rounded border border-border-strong bg-surface p-0.5">
            {(["next", "classic"] as const).map((converter) => (
              <button
                key={converter}
                type="button"
                role="radio"
                aria-checked={settings.converter === converter}
                onClick={() => setConverter(converter)}
                className={`h-7 whitespace-nowrap rounded-sm px-3 text-sm transition-colors ${
                  settings.converter === converter
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                {t(`settings:converter.${converter}`)}
              </button>
            ))}
          </div>
        </SettingsSection>
      )}
    </div>
  );
}

export function HotkeysSettingsPanel() {
  const {
    settings,
    setHotkeysEnabled,
    setHotkeyBinding,
    resetHotkeyBindings,
  } = useAppSettings();
  const { t } = useTranslation();
  const routes = getEnabledNavigationRoutes(settings);
  const bindings = settings.hotkeysCustomized
    ? settings.hotkeyBindings
    : getDefaultHotkeyBindings(settings);

  return (
    <div>
      <SettingsSection
        title={t("settings:hotkeys.title")}
        description={t("settings:hotkeys.description")}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="flex items-center gap-1 text-sm font-medium text-foreground">
                {t("settings:hotkeys.enable.title")}
                <InfoHint text={t("settings:hotkeys.enable.description")} />
              </p>
            </div>
            <button
              type="button"
              aria-label={t("settings:hotkeys.enable.toggleLabel")}
              aria-pressed={settings.hotkeysEnabled}
              onClick={() => setHotkeysEnabled(!settings.hotkeysEnabled)}
              className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${settings.hotkeysEnabled ? "bg-primary" : "bg-border-strong"}`}
            >
              <span className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${settings.hotkeysEnabled ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          </div>

          

          <div className="divide-y divide-border rounded border border-border">
            {routes.map((route) => (
              <div key={route.id} className="flex items-center justify-between gap-4 px-3 py-2.5">
                <span className="text-sm text-foreground">
                  {getRouteLabel(route, t)}
                </span>
                <Select ariaLabel={t("settings:hotkeys.routeShortcutLabel", { route: getRouteLabel(route, t) })} value={bindings[route.id] || ""} onChange={(value) => setHotkeyBinding(route.id, value)} className="h-8 min-w-[110px] text-sm" items={[{ value: "", label: t("settings:hotkeys.noShortcut") }, ...Array.from({ length: 9 }, (_, index) => String(index + 1)).map((key) => ({ value: key, label: `Ctrl + ${key}` }))]} />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={resetHotkeyBindings}
            className="inline-flex h-9 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm text-foreground hover:bg-surface-muted"
          >
            <Keyboard size={15} />
            {t("settings:hotkeys.resetAutomaticOrder")}
          </button>
          <InfoHint text={t("settings:hotkeys.automaticOrderNote")} className="ml-1" />
        </div>
      </SettingsSection>
      <SettingsSection title={t("common:shortcuts.title")}>
        <ShortcutList />
      </SettingsSection>
    </div>
  );
}

const LAST_BACKUP_KEY = "lyceum:last-periodic-backup";

export function BackupSettingsPanel() {
  const { settings, setWeeklyBackupEnabled, setBackupSelection } = useAppSettings();
  const { t } = useTranslation();
  const { locale } = useLanguage();
  const [running, setRunning] = useState(false);
  const [lastBackup, setLastBackup] = useState(() => Number(localStorage.getItem(LAST_BACKUP_KEY) || 0));

  const runBackup = async () => {
    const jobs: Promise<{ success: number; failed: number; errors: string[] }>[] = [];
    if (settings.backupDocuments && window.api?.backupAllDocuments) jobs.push(window.api.backupAllDocuments());
    if (settings.backupCategories && window.api?.backupAllCategories) jobs.push(window.api.backupAllCategories());
    if (jobs.length === 0) {
      toast.error(t("settings:backups.selectAtLeastOne"));
      return;
    }
    setRunning(true);
    try {
      const results = await Promise.all(jobs);
      const failed = results.reduce((sum, result) => sum + result.failed, 0);
      if (failed > 0) {
        toast.error(
          t("settings:backups.completedWithFailures", { count: failed }),
        );
      } else {
        const completedAt = Date.now();
        localStorage.setItem(LAST_BACKUP_KEY, String(completedAt));
        setLastBackup(completedAt);
        toast.success(t("settings:backups.completed"));
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t("settings:backups.failed"),
      );
    } finally {
      setRunning(false);
    }
  };

  const backupOptions = [
    ["backupDocuments", "settings:backups.items.libraryAndProgress"],
    ["backupCategories", "settings:backups.items.categories"],
  ] as const;

  return (
    <div>
      <SettingsSection
        title={t("settings:backups.title")}
        description={t("settings:backups.description")}
      >
        <div className="space-y-4">
          <label className="flex items-center justify-between gap-4">
            <span className="text-sm font-medium text-foreground">
              {t("settings:backups.enable")}
            </span>
            <input type="checkbox" checked={settings.weeklyBackupEnabled} onChange={(event) => setWeeklyBackupEnabled(event.target.checked)} className="h-4 w-4 accent-primary" />
          </label>
          <div className="space-y-2 rounded border border-border p-3">
            {backupOptions.map(([key, labelKey]) => (
              <label key={key} className="flex items-center gap-3 text-sm text-foreground">
                <input type="checkbox" checked={settings[key]} onChange={(event) => setBackupSelection(key, event.target.checked)} className="h-4 w-4 accent-primary" />
                {t(labelKey)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-foreground-subtle">
              {lastBackup
                ? t("settings:backups.lastBackup", {
                    date: new Date(lastBackup).toLocaleString(locale),
                  })
                : t("settings:backups.noBackupYet")}
            </span>
            <button type="button" disabled={running} onClick={() => void runBackup()} className="inline-flex h-9 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              <DatabaseBackup size={15} />
              {running
                ? t("settings:backups.running")
                : t("settings:backups.runNow")}
            </button>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        title={t("settings:backups.vocabulary.title")}
        description={t("settings:backups.vocabulary.description")}
      >
        <VocabularyBackupSection />
      </SettingsSection>
    </div>
  );
}

export function LibrarySettingsPanel() {
  const {
    settings,
    setShowSubfolderBooks,
    setUnifiedLibraryView,
    setShowContinueReading,
    setLegacyFolderGridEnabled,
  } = useAppSettings();
  const { t } = useTranslation();

  return (
    <div>
      <SettingsSection
        title={t("settings:library.folders.title")}
      >
        <div className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-1 text-sm font-medium text-foreground">
              {t("settings:library.showSubfolderBooks.title")}
              <InfoHint text={t("settings:library.showSubfolderBooks.description")} />
            </p>
          </div>
          <button
            type="button"
            aria-label={t("settings:library.showSubfolderBooks.toggleLabel")}
            onClick={() => setShowSubfolderBooks(!settings.showSubfolderBooks)}
            className={`flex h-5 w-9 flex-shrink-0 items-center rounded-full p-0.5 transition-colors ${
              settings.showSubfolderBooks ? "bg-primary" : "bg-border-strong"
            }`}
            aria-pressed={settings.showSubfolderBooks}
          >
            <span
              className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
                settings.showSubfolderBooks ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
        </div>
      </SettingsSection>
      <SettingsSection
        title={t("settings:metadata.title")}
      >
        <MetadataSettings />
      </SettingsSection>
      <SettingsSection
        title={t("settings:library.deprecated.title")}
        description={t("settings:library.deprecated.description")}
      >
        <ul className="space-y-2">
          <PluginToggleRow
            label={t("settings:plugins.folderGrid.title")}
            hint={t("settings:plugins.folderGrid.description")}
            enabled={settings.legacyFolderGridEnabled === true}
            onToggle={() => setLegacyFolderGridEnabled(settings.legacyFolderGridEnabled !== true)}
          />
          <PluginToggleRow
            label={t("settings:library.unifiedView.title")}
            hint={t("settings:library.unifiedView.description")}
            enabled={settings.unifiedLibraryView}
            onToggle={() => setUnifiedLibraryView(!settings.unifiedLibraryView)}
          />
          <PluginToggleRow
            label={t("settings:plugins.continueReading.title")}
            hint={t("settings:plugins.continueReading.description")}
            enabled={settings.showContinueReading}
            onToggle={() => setShowContinueReading(!settings.showContinueReading)}
          />
        </ul>
      </SettingsSection>
    </div>
  );
}

export function UpdatesSettingsPanel() {
  const { t } = useTranslation();
  const { locale } = useLanguage();
  const [updateState, setUpdateState] = useState<DesktopUpdateState>(DEFAULT_UPDATE_STATE);
  const [isRequesting, setIsRequesting] = useState(false);

  useEffect(() => {
    let disposed = false;

    window.api?.updatesGetStatus?.().then((state: DesktopUpdateState) => {
      if (!disposed && state) setUpdateState(state);
    });

    const unsubscribe = window.api?.onUpdatesStatusChanged?.((state: DesktopUpdateState) => {
      setUpdateState(state);
    });

    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  const checkForUpdates = async () => {
    if (!window.api?.updatesCheck) {
      toast.error(t("settings:updates.unavailable"));
      return;
    }

    try {
      setIsRequesting(true);
      const nextState = await window.api.updatesCheck();
      setUpdateState(nextState);
      if (nextState.status === "not-available") {
        toast.success(t("settings:updates.alreadyLatest"));
      } else if (nextState.status === "disabled") {
        toast(t("settings:updates.installedAppOnly"));
      }
    } catch {
      toast.error(t("settings:updates.checkFailed"));
    } finally {
      setIsRequesting(false);
    }
  };

  const downloadUpdate = async () => {
    if (!window.api?.updatesDownload) return;

    try {
      setIsRequesting(true);
      setUpdateState(await window.api.updatesDownload());
    } catch {
      toast.error(t("settings:updates.downloadFailed"));
    } finally {
      setIsRequesting(false);
    }
  };

  const installNow = async () => {
    if (!window.api?.updatesInstallNow) return;

    const result = await window.api.updatesInstallNow();
    if (!result.success) {
      toast.error(t("settings:updates.nothingToInstall"));
    }
  };

  const progress = updateState.progress?.percent ?? 0;
  const checkedAt = formatUpdateDate(updateState.checkedAt, locale);
  const downloadedAt = formatUpdateDate(updateState.downloadedAt, locale);
  const releaseDate = formatUpdateDate(updateState.updateInfo?.releaseDate, locale);
  const isChecking = updateState.status === "checking" || isRequesting;
  const isDownloading = updateState.status === "downloading";
  const isInstalling =
    updateState.status === "authorizing" ||
    updateState.status === "building" ||
    updateState.status === "installing";
  const canDownload = updateState.status === "available" && !isRequesting;
  const storeName = updateState.source !== "github" ? STORE_NAMES[updateState.source] : null;

  return (
    <div>
      <SettingsSection
        title={t("settings:updates.title")}
        description={t("settings:updates.description")}
      >
        <div className="space-y-5">
          <div className="rounded border border-border bg-background/40 p-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  Lyceum {updateState.currentVersion}
                  <button
                    type="button"
                    onClick={openWhatsNew}
                    className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-xs font-medium text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
                  >
                    <Sparkles size={12} />
                    {t("common:whatsNew.open")}
                  </button>
                </p>
                <p className="mt-1 text-sm leading-6 text-foreground-subtle">
                  {storeName
                    ? t("settings:updates.storeManaged", { store: storeName })
                    : updateState.errorCode === "download-failed"
                      ? t("settings:updates.downloadFailed")
                      : t(UPDATE_STATUS_LABEL_KEYS[updateState.status])}
                </p>
                {updateState.updateInfo?.version && updateState.updateInfo.version !== updateState.currentVersion ? (
                  <p className="mt-2 text-sm text-primary">
                    {releaseDate
                      ? t("settings:updates.availableVersion", {
                          version: updateState.updateInfo.version,
                          date: releaseDate,
                        })
                      : t("settings:updates.availableVersionNoDate", {
                          version: updateState.updateInfo.version,
                        })}
                  </p>
                ) : null}
                {checkedAt ? (
                  <p className="mt-2 text-xs text-foreground-subtle">
                    {t("settings:updates.lastCheck", { date: checkedAt })}
                  </p>
                ) : null}
                {downloadedAt ? (
                  <p className="mt-1 text-xs text-foreground-subtle">
                    {t("settings:updates.downloadFinished", { date: downloadedAt })}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                {storeName ? null : (
                <button
                  type="button"
                  onClick={checkForUpdates}
                  disabled={!updateState.canCheck || isChecking || isDownloading}
                  className="inline-flex h-9 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm font-medium text-foreground transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw size={14} className={isChecking ? "animate-spin" : ""} />
                  {t("settings:updates.check")}
                </button>
                )}
                {canDownload ? (
                  <button
                    type="button"
                    onClick={downloadUpdate}
                    className="inline-flex h-9 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover"
                  >
                    <Download size={14} />
                    {t("settings:updates.download")}
                  </button>
                ) : null}
                {updateState.canInstall ? (
                  <button
                    type="button"
                    onClick={installNow}
                    className="inline-flex h-9 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover"
                  >
                    <Download size={14} />
                    {t("settings:updates.installNow")}
                  </button>
                ) : null}
                {updateState.status === "installed" ? (
                  <button
                    type="button"
                    onClick={() => void window.api?.updatesRestart?.()}
                    className="inline-flex h-9 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover"
                  >
                    <RefreshCw size={14} />
                    {t("settings:updates.restart")}
                  </button>
                ) : null}
                {isInstalling ? (
                  <button
                    type="button"
                    disabled
                    aria-busy="true"
                    className="inline-flex h-9 cursor-wait items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground opacity-80"
                  >
                    <RefreshCw size={14} className="animate-spin" />
                    {t("settings:updates.installing")}
                  </button>
                ) : null}
              </div>
            </div>

            {isDownloading || updateState.status === "downloaded" ? (
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between text-xs text-foreground-subtle">
                  <span>{Math.round(progress)}%</span>
                  <span>
                    {formatBytes(updateState.progress?.transferred)} / {formatBytes(updateState.progress?.total)}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
                  />
                </div>
              </div>
            ) : null}

            <UpdateLog running={isInstalling} failed={Boolean(updateState.errorCode)} />

            {updateState.status === "downloaded" ? (
              <p className="mt-3 flex items-center gap-1 text-xs text-foreground-subtle">
                <InfoHint text={t("settings:updates.installLaterNote")} />
              </p>
            ) : null}

            {updateState.errorCode ? (
              <div className="mt-4 rounded border border-destructive/30 bg-destructive-muted px-3 py-2 text-sm text-destructive">
                <p>{t(UPDATE_ERROR_KEYS[updateState.errorCode])}</p>
                {updateState.manualCommand ? (
                  <code className="mt-2 block select-text break-all text-xs">{updateState.manualCommand}</code>
                ) : null}
              </div>
            ) : null}
          </div>

          {updateState.updateInfo?.releaseNotes ? (
            <div className="rounded border border-border bg-background/40 p-4">
              <p className="text-sm font-semibold text-foreground">
                {t("settings:updates.releaseNotes")}
              </p>
              <div className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-foreground-muted">
                {updateState.updateInfo.releaseNotes}
              </div>
            </div>
          ) : null}
        </div>
      </SettingsSection>
      {updateState.canBuild && <SourceUpdate status={updateState.status} />}
      {(window.api as unknown as { openLogs?: () => Promise<unknown> } | undefined)?.openLogs && (
        <SettingsSection
          title={t("settings:diagnostics.title")}
          description={t("settings:diagnostics.description")}
        >
          <button
            type="button"
            onClick={() => void (window.api as unknown as { openLogs: () => Promise<unknown> }).openLogs()}
            className="inline-flex h-9 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm text-foreground hover:bg-surface-muted"
          >
            {t("settings:diagnostics.openLogs")}
          </button>
        </SettingsSection>
      )}
    </div>
  );
}

export function DictionarySettingsPanel() {
  const {
    dictionaries,
    selectedDict,
    isLoaded: isDictsLoaded,
    isDownloading,
    downloadProgress,
    selectDictionary,
    downloadDictionary,
    deleteDictionary,
    refreshIndex,
  } = useDictionary();
  const { t } = useTranslation();
  const [dictionaryQuery, setDictionaryQuery] = useState("");
  const [dictionarySource, setDictionarySource] = useState("");
  const [dictionaryTarget, setDictionaryTarget] = useState("");
  const dictionaryLanguages = useMemo(() => {
    const names = (code: string) => {
      try {
        return new Intl.DisplayNames([navigator.language || "en"], { type: "language" }).of(code) ?? code;
      } catch {
        return code;
      }
    };
    const collect = (pick: (dict: (typeof dictionaries)[number]) => string) =>
      Array.from(new Set(dictionaries.map(pick)))
        .map((code) => ({ code, name: names(code) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    return { sources: collect((dict) => dict.sourceLang), targets: collect((dict) => dict.targetLang).filter((language) => language.code !== "*") };
  }, [dictionaries]);
  const visibleDictionaries = useMemo(() => {
    const query = dictionaryQuery.trim().toLowerCase();
    return dictionaries
      .filter((dict) => !dictionarySource || dict.sourceLang === dictionarySource)
      .filter((dict) => !dictionaryTarget || dict.targetLang === dictionaryTarget || dict.targetLang === "*")
      .filter((dict) => !query || `${dict.name} ${dict.id} ${dict.sourceLang} ${dict.targetLang}`.toLowerCase().includes(query))
      .sort((a, b) => Number(Boolean(b.isDownloaded)) - Number(Boolean(a.isDownloaded)));
  }, [dictionaries, dictionaryQuery, dictionarySource, dictionaryTarget]);

  return (
    <div>
      <SettingsSection
        title={t("settings:dictionaries.title")}
        description={t("settings:dictionaries.description")}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-foreground-muted">
            <BookOpen size={16} className="text-foreground-subtle" />
            <span>
              {t("settings:dictionaries.available", {
                count: dictionaries.length,
              })}
            </span>
          </div>
          <button
            onClick={() => refreshIndex()}
            className="inline-flex h-8 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm text-foreground transition hover:bg-surface-muted hover:text-foreground"
            title={t("settings:dictionaries.refreshList")}
          >
            <RefreshCw size={14} />
            {t("settings:dictionaries.refresh")}
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={dictionaryQuery}
            onChange={(event) => setDictionaryQuery(event.target.value)}
            placeholder={t("settings:dictionaries.search")}
            className="h-8 min-w-[160px] flex-1 rounded-md border border-input-border bg-input px-3 text-xs text-foreground outline-none placeholder:text-input-placeholder focus:border-primary"
          />
          <Select
            value={dictionarySource}
            onChange={setDictionarySource}
            ariaLabel={t("settings:dictionaries.from")}
            className="h-8"
            items={[
              { value: "", label: t("settings:dictionaries.anyFrom") },
              ...dictionaryLanguages.sources.map((language) => ({ value: language.code, label: language.name })),
            ]}
          />
          <Select
            value={dictionaryTarget}
            onChange={setDictionaryTarget}
            ariaLabel={t("settings:dictionaries.to")}
            className="h-8"
            items={[
              { value: "", label: t("settings:dictionaries.anyTo") },
              ...dictionaryLanguages.targets.map((language) => ({ value: language.code, label: language.name })),
            ]}
          />
        </div>

        {!isDictsLoaded ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : dictionaries.length === 0 ? (
          <div className="rounded border border-dashed border-border bg-background/40 px-4 py-8 text-center text-sm text-foreground-subtle">
            {t("settings:dictionaries.empty")}
          </div>
        ) : (
          <div className="max-h-[480px] overflow-y-auto rounded border border-border">
            {visibleDictionaries.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-foreground-subtle">{t("settings:dictionaries.noMatch")}</p>
            )}
            {visibleDictionaries.map((dict) => {
              const progress = downloadProgress[dict.id] || 0;
              const isDownloadingThis =
                isDownloading && progress > 0 && progress < 100;

              return (
                <div
                  key={dict.id}
                  className={`flex items-center justify-between gap-4 border-b border-border px-4 py-3 last:border-b-0 ${
                    selectedDict === dict.id
                      ? "bg-primary-muted"
                      : "bg-background/30"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {dict.name}
                    </p>
                    <p className="mt-1 text-xs text-foreground-subtle">
                      {dict.targetLang === "*"
                        ? t("settings:dictionaries.wiktionaryPack", { source: dict.sourceLang.toUpperCase() })
                        : t("settings:dictionaries.languagePair", {
                          source: dict.sourceLang.toUpperCase(),
                          target: dict.targetLang.toUpperCase(),
                        })}
                      {dict.size > 0 &&
                        ` - ${(dict.size / (1024 * 1024)).toFixed(1)}MB`}
                      {dict.headwords ? ` - ${t("settings:dictionaries.headwords", { count: dict.headwords })}` : ""}
                      {dict.provider === "freedict" ? " - FreeDict" : ""}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {isDownloadingThis ? (
                      <div className="flex items-center gap-2 text-sm text-foreground-muted">
                        <RefreshCw size={14} className="animate-spin" />
                        {progress}%
                      </div>
                    ) : dict.isDownloaded ? (
                      <>
                        {dict.targetLang !== "*" && <button
                          onClick={() => selectDictionary(dict.id)}
                          className={`h-8 rounded px-3 text-sm font-medium transition ${
                            selectedDict === dict.id
                              ? "bg-surface-muted text-foreground"
                              : "bg-surface-muted text-foreground hover:bg-border-strong hover:text-foreground"
                          }`}
                        >
                          {selectedDict === dict.id
                            ? t("settings:dictionaries.active")
                            : t("settings:dictionaries.activate")}
                        </button>}
                        <button
                          onClick={() => deleteDictionary(dict.id)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded text-foreground-subtle transition hover:bg-destructive-muted hover:text-destructive"
                          title={t("settings:dictionaries.remove")}
                          aria-label={t("settings:dictionaries.removeLabel")}
                        >
                          <Trash2 size={16} />
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => downloadDictionary(dict.id)}
                        disabled={isDownloading}
                        className="inline-flex h-8 items-center gap-2 rounded bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Download size={14} />
                        {t("settings:dictionaries.download")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SettingsSection>
    </div>
  );
}

function ZoomSettingsSection() {
  const { t } = useTranslation();
  const [zoomFactor, setZoomFactorLocal] = useState(1);

  useEffect(() => {
    window.api?.getZoomFactor().then((factor) => {
      setZoomFactorLocal(factor);
    });

    const unsubscribe = window.api?.onZoomFactorChanged((factor) => {
      setZoomFactorLocal(factor);
    });

    return () => {
      unsubscribe?.();
    };
  }, []);

  const zoomPercent = Math.round(zoomFactor * 100);

  const handleZoomIn = () => {
    window.api?.zoomIn();
  };

  const handleZoomOut = () => {
    window.api?.zoomOut();
  };

  const handleReset = () => {
    window.api?.zoomReset();
  };

  const handleSliderChange = (e: ChangeEvent<HTMLInputElement>) => {
    const value = Number(e.target.value) / 100;
    setZoomFactorLocal(value);
    window.api?.setZoomFactor(value);
  };

  return (
      <SettingsSection
        title={t("settings:zoom.title")}
        description={t("settings:zoom.description")}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <button
              onClick={handleZoomOut}
              className="inline-flex h-9 w-9 items-center justify-center rounded border border-border-strong bg-background/40 text-foreground transition hover:bg-surface-muted hover:text-foreground"
              title={t("settings:zoom.zoomOut")}
              aria-label={t("settings:zoom.zoomOut")}
            >
              <Minus size={16} />
            </button>

            <div className="flex-1">
              <input
                type="range"
                min={50}
                max={300}
                value={zoomPercent}
                onChange={handleSliderChange}
                className="w-full accent-primary"
              />
            </div>

            <button
              onClick={handleZoomIn}
              className="inline-flex h-9 w-9 items-center justify-center rounded border border-border-strong bg-background/40 text-foreground transition hover:bg-surface-muted hover:text-foreground"
              title={t("settings:zoom.zoomIn")}
              aria-label={t("settings:zoom.zoomIn")}
            >
              <Plus size={16} />
            </button>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-foreground-muted">{zoomPercent}%</span>
            <button
              onClick={handleReset}
              className="inline-flex h-8 items-center gap-2 rounded border border-border-strong bg-surface px-3 text-sm text-foreground transition hover:bg-surface-muted hover:text-foreground"
            >
              <RotateCcw size={14} />
              {t("settings:zoom.reset")}
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-foreground-subtle">
            <span className="inline-flex items-center gap-1.5"><Keys keys={["Ctrl", "+"]} /><Keys keys={["Ctrl", "−"]} /><Keys keys={["Ctrl", "0"]} /></span>
          </div>
        </div>
      </SettingsSection>
  );
}

function MotionSettingsSection() {
  const { settings, setReducedEffects, setSelectionAnimation, setPerformanceMode, economyMode, effectiveReducedEffects, hardware } = useAppSettings();
  const { t } = useTranslation();

  return (
      <SettingsSection
        title={t("settings:performance.title")}
        description={t("settings:performance.description")}
      >
        <div className="mb-5 space-y-2">
          <p className="flex items-center gap-1 text-sm font-medium text-foreground">
            {t("settings:performance.mode.title")}
            <InfoHint
              text={
                <>
                  <span className="block">{t(`settings:performance.mode.hints.${settings.performanceMode}`)}</span>
                  {hardware && (
                    <span className="mt-1 block text-foreground-subtle">
                      {t("settings:performance.mode.detected", {
                        cpus: hardware.cpus,
                        memory: hardware.memoryGb,
                        gpu: hardware.gpuAccelerated ? "" : t("settings:performance.mode.noGpu"),
                      })}
                    </span>
                  )}
                </>
              }
              label={t("settings:performance.mode.title")}
            />
          </p>
          <div role="radiogroup" aria-label={t("settings:performance.mode.title")} className="inline-flex rounded border border-border-strong bg-surface p-0.5">
            {PERFORMANCE_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={settings.performanceMode === mode}
                onClick={() => setPerformanceMode(mode)}
                className={`h-7 rounded-sm px-3 text-sm transition-colors ${
                  settings.performanceMode === mode
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                {t(`settings:performance.mode.options.${mode}`)}
              </button>
            ))}
          </div>
          {economyMode && settings.performanceMode === "auto" && (
            <p className="text-xs text-foreground-subtle">{t("settings:performance.mode.activeEconomy")}</p>
          )}
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-1 text-sm font-medium text-foreground">
              {t("settings:performance.reduceEffects.title")}
              <InfoHint text={t("settings:performance.reduceEffects.description")} />
            </p>
          </div>
          <button
            type="button"
            aria-label={t("settings:performance.reduceEffects.toggleLabel")}
            onClick={() => setReducedEffects(!settings.reducedEffects)}
            className={`flex h-5 w-9 flex-shrink-0 items-center rounded-full p-0.5 transition-colors ${
              settings.reducedEffects ? "bg-primary" : "bg-border-strong"
            }`}
            aria-pressed={settings.reducedEffects}
          >
            <span
              className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
                settings.reducedEffects ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-1 text-sm font-medium text-foreground">
              {t("settings:performance.selectionAnimation.title")}
              <InfoHint text={t("settings:performance.selectionAnimation.description")} />
            </p>
            {effectiveReducedEffects && settings.selectionAnimation && (
              <p className="mt-0.5 text-xs text-foreground-subtle">{t("settings:performance.selectionAnimation.reducedHint")}</p>
            )}
          </div>
          <button
            type="button"
            aria-label={t("settings:performance.selectionAnimation.toggleLabel")}
            onClick={() => setSelectionAnimation(!settings.selectionAnimation)}
            className={`flex h-5 w-9 flex-shrink-0 items-center rounded-full p-0.5 transition-colors ${
              settings.selectionAnimation ? "bg-primary" : "bg-border-strong"
            }`}
            aria-pressed={settings.selectionAnimation}
          >
            <span
              className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
                settings.selectionAnimation ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </SettingsSection>
  );
}

function PluginToggleRow({
  label,
  hint,
  enabled,
  onToggle,
}: {
  label: string;
  hint: string;
  enabled: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex items-center justify-between gap-4 rounded border border-border bg-background/40 px-3 py-2.5">
      <div>
        <p className="flex items-center gap-1 text-sm font-medium text-foreground">
          {label}
          <InfoHint text={hint} />
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={t("settings:beta.toggleLabel", { feature: label })}
        onClick={onToggle}
        className={`flex h-5 w-9 flex-shrink-0 items-center rounded-full p-0.5 transition-colors ${
          enabled ? "bg-primary" : "bg-border-strong"
        }`}
      >
        <span
          className={`h-4 w-4 rounded-full bg-primary-foreground transition-transform ${
            enabled ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </li>
  );
}

const BETA_FEATURES = ["pdfBuilder", "loggedBooks", "kindleMarks", "googleDrive", "kindleEmail"] as const;

export function PluginsSettingsPanel() {
  const {
    settings,
    setBetaFeature,
  } = useAppSettings();
  const available = useAvailableBetaFeatures();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { t } = useTranslation();

  const toggle = (feature: (typeof BETA_FEATURES)[number]) => {
    const next = !settings.betaFeatures[feature];
    setBetaFeature(feature, next);
    if (feature === "pdfBuilder" && !next && pathname === "/pdf-builder") navigate("/");
  };

  return (
    <div>
      <SettingsSection
        title={t("settings:plugins.betaFeatures")}
        description={t("settings:plugins.betaFeaturesDescription")}
      >
        <ul className="space-y-2">
          {BETA_FEATURES.filter((feature) => available[feature]).map((feature) => (
            <PluginToggleRow
              key={feature}
              label={t(`settings:beta.features.${feature}.label`)}
              hint={t(`settings:beta.features.${feature}.hint`)}
              enabled={settings.betaFeatures[feature]}
              onToggle={() => toggle(feature)}
            />
          ))}
        </ul>
      </SettingsSection>
    </div>
  );
}
