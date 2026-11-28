import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { useTranslation } from "../i18n";

/** Minimize / maximize / close buttons for the frameless Electron windows. */
export default function WindowControls() {
  const { t } = useTranslation();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const checkMaximized = async () => {
      const maximized = await window.api.windowIsMaximized();
      setIsMaximized(maximized);
    };
    void checkMaximized();

    const interval = setInterval(checkMaximized, 500);
    return () => clearInterval(interval);
  }, []);

  const handleMaximize = async () => {
    await window.api.windowMaximize();
    setIsMaximized(await window.api.windowIsMaximized());
  };

  return (
    <div className="flex items-center" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
      <button
        onClick={() => window.api.windowMinimize()}
        title={t("navigation:titleBar.minimize")}
        aria-label={t("navigation:titleBar.minimize")}
        className="w-10 h-10 flex items-center justify-center text-foreground-muted hover:bg-surface-muted hover:text-foreground cursor-pointer"
      >
        <Minus size={16} />
      </button>
      <button
        onClick={() => void handleMaximize()}
        title={isMaximized ? t("navigation:titleBar.restore") : t("navigation:titleBar.maximize")}
        aria-label={isMaximized ? t("navigation:titleBar.restore") : t("navigation:titleBar.maximize")}
        className="w-10 h-10 flex items-center justify-center text-foreground-muted hover:bg-surface-muted hover:text-foreground cursor-pointer"
      >
        {isMaximized ? <Copy size={14} className="rotate-180" /> : <Square size={14} />}
      </button>
      <button
        onClick={() => window.api.windowClose()}
        title={t("navigation:titleBar.close")}
        aria-label={t("navigation:titleBar.close")}
        className="w-10 h-10 flex items-center justify-center text-foreground-muted hover:bg-destructive hover:text-destructive-foreground cursor-pointer"
      >
        <X size={16} />
      </button>
    </div>
  );
}
