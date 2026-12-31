import { useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Square } from "lucide-react";
import { loadSendPrefs, loadTransferMode, saveTransferMode, usbSendOptions } from "../../../features/kindle/deviceSending";
import { toKindleSendPayload } from "../../../features/kindle/kindleConversion";
import { describeKindleError, type KindleErrorLike } from "../../../features/kindle/kindleSendMessages";
import { bestFileOfEachBook } from "../../../features/kindle/kindleSendPlan";
import { useTranslation } from "../../../i18n";
import type { LibraryDevice } from "../../../types/DeviceTypes";
import type { BookWithThumbnail } from "../../../types/LibraryTypes";
import { accountDevices, toastOf } from "../../../features/devices/account/useAccountDevices";
import { isAccountBook, QueueError, type QueueErrorCode } from "../../../features/devices/account/model";
import DeviceTransferDialog, { goesByAccount, type ConnectedDevice, type TransferRequest } from "../components/dialogs/DeviceTransferDialog";
import { getTitleWithoutExtension } from "../utils";

type Action = "copy" | "move";
const ERRORS = {
  offline: "library:devices.queue.offline",
  "queue-full": "library:devices.queue.full",
  "too-large": "library:devices.queue.tooLarge",
  "file-not-found": "library:devices.queue.fileGone",
  server: "library:devices.queue.failed",
} as const satisfies Record<QueueErrorCode, string>;
type SendResult = KindleErrorLike & { fileHash: string; success: boolean; sourceRemoved?: boolean };

interface DeviceTransferOptions {
  /** The ones reached by the account; the plugged ones are asked for at each send. */
  devices: LibraryDevice[];
  folders: string[];
  /** `moved`: some of the books are no longer where they were. */
  onDone: (moved: boolean) => void;
}

/**
 * Books going from the library to an e-reader, and back, with the choices kept
 * in the settings: the send panel is only for who wants to change them.
 */
export function useDeviceTransfer({ devices: known, folders, onDone }: DeviceTransferOptions) {
  const { t, i18n } = useTranslation();
  const [request, setRequest] = useState<TransferRequest | null>(null);
  const runningRef = useRef(false);

  const send = useCallback(async (files: BookWithThumbnail[], device: ConnectedDevice, action: Action) => {
    const id = toast.loading("");
    const show = (index: number) => toast.loading(() => (
      <span className="flex items-center gap-3">
        <span className="min-w-0">
          <span className="block max-w-64 truncate">{getTitleWithoutExtension(files[index]!.title, files[index]!.fileType)}</span>
          <span className="block text-xs tabular-nums opacity-70">{device.name} · {index + 1}/{files.length}</span>
        </span>
        <button type="button" onClick={() => void window.api.cancelKindleSend()} aria-label={t("library:kindle.run.stop")} title={t("library:kindle.run.stop")} className="cursor-pointer rounded-sm p-1.5 hover:bg-surface-muted">
          <Square size={13} />
        </button>
      </span>
    ), { id });
    show(0);
    const stopListening = window.api.onKindleSendProgress(({ fileHash }) => {
      const index = files.findIndex((file) => file.fileHash === fileHash);
      if (index >= 0) show(index);
    });
    try {
      const response = await window.api.sendBooksToKindle({
        deviceId: device.id,
        books: files.map(toKindleSendPayload),
        removeSource: action === "move",
        ...usbSendOptions(i18n.language),
      });
      const results = (response.results ?? []) as SendResult[];
      const sent = results.filter((result) => result.success);
      const failed = results.filter((result) => !result.success && result.errorCode !== "canceled");
      if (sent.length > 0) toast.success(t(action === "move" ? "library:transfer.movedTo" : "library:transfer.copiedTo", { count: sent.length, place: device.name }), { id });
      else toast.dismiss(id);
      if (results.length === 0) toast.error(describeKindleError(response).message);
      if (failed.length > 0) toast.error(`${t("library:kindle.toasts.failed", { count: failed.length })}: ${describeKindleError(failed[0]!).message}`);
      const kept = action === "move" ? sent.filter((result) => !result.sourceRemoved).length : 0;
      if (kept > 0) toast(t("library:transfer.keptHere", { count: kept }));
      return action === "move" && sent.length > kept;
    } finally {
      stopListening();
    }
  }, [i18n.language, t]);

  /** To the queue of a device of the account; it takes them when its app is open. */
  const enqueue = useCallback(async (files: BookWithThumbnail[], device: ConnectedDevice, action: Action) => {
    const id = toastOf(device.id);
    const errors = new Map<string, number>();
    let queued = 0;
    for (const [index, file] of files.entries()) {
      const title = getTitleWithoutExtension(file.title, file.fileType);
      toast.loading(t("library:devices.queue.sending", { title, place: device.name, current: index + 1, total: files.length }), { id });
      try {
        await accountDevices.send(device.id, { fileHash: file.fileHash, title }, action);
        queued += 1;
      } catch (error) {
        const code = error instanceof QueueError ? error.code : "server";
        errors.set(code, (errors.get(code) ?? 0) + 1);
        // Without a connection, or without room, the next ones would fail too.
        if (code === "offline" || code === "queue-full") break;
      }
    }
    if (queued > 0) toast.success(t("library:devices.queue.queued", { count: queued, place: device.name }), { id });
    else toast.dismiss(id);
    for (const code of errors.keys()) toast.error(t(ERRORS[code as QueueErrorCode]));
  }, [t]);

  const bring = useCallback(async (files: BookWithThumbnail[], folder: string | null, action: Action) => {
    const id = toast.loading(t("library:transfer.bringing", { count: files.length }));
    const result = await window.api.bringUsbBooks(files.map((file) => file.fileHash), folder, action);
    const place = folder || t("library:folders.root");
    if (result.imported.length > 0) toast.success(t(action === "move" ? "library:transfer.movedTo" : "library:transfer.copiedTo", { count: result.imported.length, place }), { id });
    else toast.dismiss(id);
    if (result.errors.length > 0) toast.error(result.errors.slice(0, 3).join("\n"));
    if (result.kept > 0) toast(t("library:transfer.keptThere", { count: result.kept }));
    return action === "move" && result.imported.length > result.kept;
  }, [t]);

  /** Asks the devices of the account for their books; they send them when their app is open. */
  const ask = useCallback(async (files: BookWithThumbnail[], folder: string | null, action: Action, open = false) => {
    const errors = new Set<QueueErrorCode>();
    const asked: BookWithThumbnail[] = [];
    for (const file of files) {
      try {
        await accountDevices.ask({ fileHash: file.fileHash, fileName: file.fileName ?? null, title: getTitleWithoutExtension(file.title, file.fileType), fileSize: file.fileSize }, action, { folder, open });
        asked.push(file);
      } catch (error) {
        const code = error instanceof QueueError ? error.code : "server";
        errors.add(code);
        if (code === "offline" || code === "queue-full") break;
      }
    }
    const from = known.find((device) => asked.some((file) => file.fileHash.startsWith(`${device.id}:`)));
    if (from) toast.success(t(from.connected ? "library:devices.queue.asked" : "library:devices.queue.askedAway", { count: asked.length, place: from.name }), { id: toastOf(from.id) });
    for (const code of errors) toast.error(t(ERRORS[code]));
  }, [known, t]);

  /** One transfer at a time: the device is slow, and a second one would stop the first. */
  const run = useCallback(async (work: () => Promise<boolean>) => {
    if (runningRef.current) {
      toast.error(t("library:transfer.busy"));
      return;
    }
    runningRef.current = true;
    let moved = false;
    try {
      moved = await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("library:kindle.toasts.sendFailed"));
    } finally {
      runningRef.current = false;
      onDone(moved);
    }
  }, [onDone, t]);

  /** Books of the library for a device: the one asked for, or the one chosen then. */
  const sendToDevice = useCallback(async (chosen: BookWithThumbnail[], wanted?: LibraryDevice) => {
    if (chosen.length === 0) return;
    const account = known.filter((device) => device.link === "account").map(({ id, name, kind, accepts = [] }) => ({ id, name, kind, accepts }));
    const devices = [...(await window.api.listKindleDevices()) as ConnectedDevice[], ...account];
    if (devices.length === 0) {
      toast.error(t("library:kindle.errors.no-device"));
      return;
    }
    const target = wanted ? devices.find((device) => device.id === wanted.sendId) : devices.length === 1 ? devices[0] : undefined;
    if (wanted && !target) {
      toast.error(t("library:kindle.errors.no-device"));
      return;
    }
    // A book with several formats goes in the one the device reads best.
    const best = target ?? devices[0]!;
    const fits = best.accepts ? chosen.filter((file) => goesByAccount(file, best)) : chosen;
    const files = bestFileOfEachBook(fits.length > 0 ? fits : chosen, best.kind === "kindle");
    const mode = loadTransferMode();
    if (mode === "ask" || !target || (target.accepts && fits.length === 0)) setRequest({ files, to: { devices, chosen: target?.id } });
    else if (target.accepts) await enqueue(files, target, mode);
    else await run(() => send(files, target, mode));
  }, [enqueue, known, run, send, t]);

  /** Books of a device, for a folder of the library. */
  const bringNow = useCallback((files: BookWithThumbnail[], folder: string | null, action: Action) => {
    const remote = files.filter((file) => isAccountBook(file.fileHash));
    const plugged = files.filter((file) => !isAccountBook(file.fileHash));
    if (remote.length > 0) void ask(remote, folder, action);
    if (plugged.length > 0) void run(() => bring(plugged, folder, action));
  }, [ask, bring, run]);
  const bringToFolder = useCallback((files: BookWithThumbnail[], folder: string | null, action?: Action) => {
    if (files.length === 0) return;
    const mode = action ?? loadTransferMode();
    if (mode === "ask") setRequest({ files, to: { folder } });
    else bringNow(files, folder, mode);
  }, [bringNow]);
  /** To read it here: opened as soon as it arrives. */
  const bringToOpen = useCallback((file: BookWithThumbnail) => void ask([file], null, "copy", true), [ask]);

  const dialog = (
    <DeviceTransferDialog
      request={request}
      folders={folders}
      convertToAzw3={loadSendPrefs().convertToAzw3}
      onClose={() => setRequest(null)}
      onConfirm={({ files, to }, target, action, remember) => {
        setRequest(null);
        if (remember) saveTransferMode(action);
        if (!("devices" in to)) bringNow(files, target || null, action);
        else {
          const device = to.devices.find((item) => item.id === target);
          if (device?.accepts) void enqueue(files.filter((file) => goesByAccount(file, device)), device, action);
          else if (device) void run(() => send(files, device, action));
        }
      }}
    />
  );
  return { sendToDevice, bringToFolder, bringToOpen, dialog };
}
