import { getSupabaseClient, getSupabaseConfig } from "../../../lib/supabase";

/** The account this installation is in the list of. */
const LISTED_KEY = "lyceum:device-listed-in";
/** Someone who signed out before this installation could be taken from the list. */
const GOODBYE_KEY = "lyceum:device-goodbye";

interface Goodbye { userId: string; deviceId: string; access: string; refresh: string }

export const listedIn = () => localStorage.getItem(LISTED_KEY);
export const setListedIn = (userId: string | null) => {
  if (userId) localStorage.setItem(LISTED_KEY, userId);
  else localStorage.removeItem(LISTED_KEY);
};

/** Kept only until there is a connection; saying goodbye also ends this session on the server. */
export async function prepareGoodbye(userId: string, deviceId: string) {
  const { data } = await getSupabaseClient().auth.getSession();
  const session = data.session;
  if (session?.user.id !== userId) return;
  const goodbye: Goodbye = { userId, deviceId, access: session.access_token, refresh: session.refresh_token };
  localStorage.setItem(GOODBYE_KEY, JSON.stringify(goodbye));
}

const readGoodbye = (): Goodbye | null => {
  try {
    return JSON.parse(localStorage.getItem(GOODBYE_KEY) ?? "null");
  } catch {
    return null;
  }
};

async function say(goodbye: Goodbye) {
  const config = getSupabaseConfig();
  if (!config) return;
  const ask = (path: string, method: string, token: string, body?: unknown) => fetch(`${config.url.replace(/\/$/, "")}${path}`, {
    method,
    headers: { apikey: config.anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const forget = (token: string) => ask(`/rest/v1/devices?id=eq.${goodbye.deviceId}`, "DELETE", token);
  let { access } = goodbye;
  let answer = await forget(access);
  if (answer.status === 401) {
    const renewed = await ask("/auth/v1/token?grant_type=refresh_token", "POST", config.anonKey, { refresh_token: goodbye.refresh });
    if (renewed.status >= 500) throw new Error("The server is out");
    // The session is over: there is no way left to ask.
    if (!renewed.ok) return;
    const tokens = await renewed.json() as { access_token: string; refresh_token: string };
    access = tokens.access_token;
    // The old code is worth nothing now.
    localStorage.setItem(GOODBYE_KEY, JSON.stringify({ ...goodbye, access, refresh: tokens.refresh_token }));
    answer = await forget(access);
  }
  if (answer.status >= 500) throw new Error("The server is out");
  await ask("/auth/v1/logout?scope=local", "POST", access).catch(() => undefined);
}

let saying: Promise<void> | null = null;

/** Says a goodbye left for later, unless that person is back. Without a connection, it goes on waiting. */
export function sayGoodbye(signedIn: string | null | undefined): Promise<void> {
  saying ??= (async () => {
    const goodbye = readGoodbye();
    if (!goodbye) return;
    try {
      if (goodbye.userId !== signedIn) await say(goodbye);
      localStorage.removeItem(GOODBYE_KEY);
    } catch {
      // Tried again when the connection is back, or the app is opened.
    }
  })().finally(() => { saying = null; });
  return saying;
}
