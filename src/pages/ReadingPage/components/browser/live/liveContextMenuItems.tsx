import { ArrowLeft, ArrowRight, BookA, Copy, ExternalLink, Link2, RotateCw, SquarePlus } from "lucide-react";
import { useTranslation } from "../../../../../i18n";
import type { LiveContextMenuItem } from "./LiveContextMenu";

const noop = () => undefined;

/** Builds the menu for what was right-clicked (selection, link, page). */
export function useLiveContextMenuItems() {
  const { t } = useTranslation();
  return (request: { linkURL: string; selectionText: string }, actions: {
    lookUp: () => void;
    copy: () => void;
    openLink: (url: string) => void;
    copyLink: (url: string) => void;
    back: () => void;
    forward: () => void;
    reload: () => void;
    openExternal: () => void;
    canGoBack: boolean;
    canGoForward: boolean;
  }): LiveContextMenuItem[] => {
    const items: LiveContextMenuItem[] = [];
    const selection = request.selectionText.trim();
    if (selection) {
      items.push({ id: "lookup", label: t("tabs:web.live.lookUp"), icon: <BookA size={14} />, onSelect: actions.lookUp });
      items.push({ id: "copy", label: t("tabs:web.live.copy"), icon: <Copy size={14} />, onSelect: actions.copy });
    }
    if (/^https?:\/\//i.test(request.linkURL)) {
      if (items.length) items.push({ id: "separator-link", label: "", icon: null, onSelect: noop });
      items.push({ id: "open-link", label: t("tabs:web.live.openLinkNewTab"), icon: <SquarePlus size={14} />, onSelect: () => actions.openLink(request.linkURL) });
      items.push({ id: "copy-link", label: t("tabs:web.live.copyLink"), icon: <Link2 size={14} />, onSelect: () => actions.copyLink(request.linkURL) });
    }
    if (items.length) items.push({ id: "separator-page", label: "", icon: null, onSelect: noop });
    items.push({ id: "back", label: t("tabs:toolbar.back"), icon: <ArrowLeft size={14} />, disabled: !actions.canGoBack, onSelect: actions.back });
    items.push({ id: "forward", label: t("tabs:toolbar.forward"), icon: <ArrowRight size={14} />, disabled: !actions.canGoForward, onSelect: actions.forward });
    items.push({ id: "reload", label: t("tabs:web.live.reload"), icon: <RotateCw size={14} />, onSelect: actions.reload });
    items.push({ id: "external", label: t("tabs:toolbar.openInBrowser"), icon: <ExternalLink size={14} />, onSelect: actions.openExternal });
    return items;
  };
}
