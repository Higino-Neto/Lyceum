import { useCallback } from "react";
import { useTabContext } from "../../contexts/TabContext";
import { findSplit, splitPartner } from "../reader-tabs/model/tabsModel";
import { isSameLocation } from "../reader-tabs/model/tabsModel";
import { NOTES_LOCATION } from "../reader-tabs/model/locations";
import type { NoteAnchor, NoteSource } from "../../core/notes";
import { requestNoteFocus, requestReveal } from "./notebookSession";
import { locationFromSource } from "./sources";

function isReader(kind: string | undefined) {
  return kind === "book" || kind === "web";
}

/**
 * Opening and closing the Caderno, and going from a note back to the passage
 * it came from. The Caderno is a single tab that sits beside the reader.
 */
export function useNotebookControls() {
  const { tabs, splits, activeTabId, visibleTabIds, openLocation, removeTab } = useTabContext();
  const notesTab = tabs.find((tab) => tab.kind === "notes") ?? null;
  const notebookVisible = Boolean(notesTab && visibleTabIds.includes(notesTab.id));

  /** Shows the Caderno beside `readerTabId` (the active tab by default). */
  const showNotebook = useCallback((readerTabId?: string) => {
    const reader = tabs.find((tab) => tab.id === (readerTabId ?? activeTabId));
    if (notesTab && visibleTabIds.includes(notesTab.id) && (!reader || splitPartner(splits, notesTab.id) === reader.id || reader.id === notesTab.id)) {
      return notesTab.id;
    }
    return openLocation(NOTES_LOCATION, {
      disposition: reader && isReader(reader.kind) ? "split" : "new",
      tabId: reader?.id,
    });
  }, [activeTabId, notesTab, openLocation, splits, tabs, visibleTabIds]);

  const toggleNotebook = useCallback(() => {
    if (notesTab && notebookVisible) {
      removeTab(notesTab.id);
      return;
    }
    showNotebook();
  }, [notebookVisible, notesTab, removeTab, showNotebook]);

  /** Opens a note in the Caderno (beside the reader it came from). */
  const openNote = useCallback((noteId: string, readerTabId?: string, edit = true) => {
    showNotebook(readerTabId);
    requestNoteFocus(noteId, edit);
  }, [showNotebook]);

  /**
   * Brings a passage into view: in the reader beside the Caderno when it
   * already shows that source, otherwise by opening the source there.
   */
  const revealAnchor = useCallback((anchor: NoteAnchor, source: NoteSource | undefined) => {
    requestReveal(anchor);
    const notebookId = notesTab?.id;
    const partnerId = notebookId ? splitPartner(splits, notebookId) : undefined;
    const partner = tabs.find((tab) => tab.id === partnerId);
    if (partner && partner.fileHash === anchor.sourceKey) return;
    const visibleReader = tabs.find((tab) => visibleTabIds.includes(tab.id) && tab.fileHash === anchor.sourceKey);
    if (visibleReader) return;
    const location = source ? locationFromSource(source) : null;
    if (!location) return;
    const alreadyOpen = tabs.some((tab) => isSameLocation(tab, location));
    if (partner && !alreadyOpen && findSplit(splits, notebookId)) {
      openLocation(location, { disposition: "current", tabId: partner.id });
    } else {
      openLocation(location, { disposition: "split", tabId: notebookId ?? activeTabId ?? undefined });
    }
  }, [activeTabId, notesTab?.id, openLocation, splits, tabs, visibleTabIds]);

  return { notesTab, notebookVisible, showNotebook, toggleNotebook, openNote, revealAnchor };
}
