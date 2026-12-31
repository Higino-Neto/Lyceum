import { getSupabaseClient } from "../../../lib/supabase";
import { DEVICE_SYNC_BUCKET, inspectStorageError } from "../../device-sync/deviceSync";
import { QueueError, type AccountPort, type ShelfBook } from "./model";

const FILES_AT_ONCE = 200;

interface Failure { message?: string; code?: string }

function explain(error: Failure): QueueError {
  const message = error.message ?? "";
  if (message.includes("QUEUE_FULL")) return new QueueError("queue-full");
  if (!error.code && /fetch|network|timeout/i.test(message)) return new QueueError("offline", message);
  return new QueueError("server", message);
}

const check = ({ error }: { error: Failure | null }) => { if (error) throw explain(error); };

/** The tables of migrations 025 and 026, and the files beside them. */
export function createSupabasePort(userId: string): AccountPort {
  const client = getSupabaseClient();
  const storage = () => client.storage.from(DEVICE_SYNC_BUCKET);
  const folder = `${userId}/transfers`;
  const pathOf = (id: string) => `${folder}/${id}`;
  const fail = async (error: unknown): Promise<never> => {
    const { status, message } = await inspectStorageError(error);
    throw status === 413 ? new QueueError("too-large") : explain({ message, code: status === null ? undefined : String(status) });
  };

  return {
    async hello(own, start) {
      const { data, error } = await client.rpc("device_hello", {
        p_id: own.id, p_name: own.name, p_kind: own.kind, p_platform: own.platform, p_version: own.version, p_accepts: own.accepts, p_start: start,
      });
      // The function does not exist on this server.
      if (error?.code === "PGRST202") return null;
      if (error) throw explain(error);
      return data;
    },
    create: async (row) => check(await client.from("device_transfers").insert(row)),
    offer: async (id, file) => check(await client.from("device_transfers").update({ ...file, state: "uploading" }).eq("id", id)),
    async readShelf(deviceId) {
      const { data, error } = await client.from("device_shelves").select("tag, books").eq("device_id", deviceId).maybeSingle();
      check({ error });
      return data as { tag: string; books: ShelfBook[] } | null;
    },
    shareShelf: async (ownId, shelf) => check(await client.rpc("share_device_shelf", { p_id: ownId, p_tag: shelf?.tag ?? null, p_books: shelf?.books ?? null })),
    setState: async (id, state, problem = null) => check(await client.from("device_transfers").update({ state, error: problem }).eq("id", id)),
    removeRow: async (id) => check(await client.from("device_transfers").delete().eq("id", id)),
    async upload(id, bytes) {
      const { error } = await storage().upload(pathOf(id), new Blob([bytes as BlobPart]), { contentType: "application/octet-stream", upsert: false });
      if (!error) return;
      const { status, message } = await inspectStorageError(error);
      if (status !== 409 && !/already exists/i.test(message)) await fail(error);
    },
    async download(id) {
      const { data, error } = await storage().download(pathOf(id));
      if (data) return new Uint8Array(await data.arrayBuffer());
      const { status, message } = await inspectStorageError(error);
      if (status === 404 || /not.?found/i.test(message)) return null;
      return fail(error);
    },
    async listFiles() {
      const { data, error } = await storage().list(folder, { limit: FILES_AT_ONCE });
      if (error) return fail(error);
      return data.map((file) => file.name);
    },
    async removeFiles(ids) {
      const { error } = await storage().remove(ids.map(pathOf));
      if (error) await fail(error);
    },
    rename: async (id, name) => check(await client.from("devices").update({ name }).eq("id", id)),
    forget: async (id) => check(await client.from("devices").delete().eq("id", id)),
  };
}
