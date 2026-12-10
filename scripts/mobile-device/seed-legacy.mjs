// Seeds the .dev build with books for measuring the legacy (pre-3.0) app:
// copies files from Download/LyceumTest into the app's private storage with
// run-as (debuggable builds only) and writes a library state via DevTools.
// Usage: node scripts/mobile-device/seed-legacy.mjs
import { PACKAGE, connectCdp, shell, sleep } from "./lib.mjs";

const SOURCE = "/sdcard/Download/LyceumTest";
const TMP = "/data/local/tmp/lyceum-seed";
const files = shell(`ls ${SOURCE}`).split("\n").map((name) => name.trim()).filter(Boolean);
shell(`rm -rf ${TMP} && mkdir -p ${TMP}`);
const books = [];
for (const [index, name] of files.entries()) {
  const ext = name.split(".").pop().toLowerCase();
  if (!["pdf", "epub", "txt"].includes(ext)) continue;
  const id = `book_seed_${index}`;
  const storagePath = `lyceum-books/root/${id}.${ext}`;
  shell(`cp "${SOURCE}/${name}" ${TMP}/${id}.${ext} && chmod 644 ${TMP}/${id}.${ext}`);
  shell(`run-as ${PACKAGE} sh -c 'mkdir -p files/lyceum-books/root && cp ${TMP}/${id}.${ext} files/${storagePath}'`);
  const size = Number(shell(`stat -c %s ${TMP}/${id}.${ext}`).trim());
  books.push({
    id, title: name.replace(/\.[^.]+$/, ""), fileName: name, fileType: ext, storagePath, fileSize: size,
    importedAt: new Date().toISOString(), currentPage: 1, totalPages: 1, category: "Geral", isFavorite: false,
  });
}
shell(`rm -rf ${TMP}`);
const cdp = await connectCdp();
const state = { schemaVersion: 5, books, folders: [], sourceFolders: [], categories: ["Geral"] };
await cdp.eval(`(async () => {
  const value = ${JSON.stringify(JSON.stringify(state))};
  localStorage.setItem("lyceum_mobile_library_state", value);
  await window.Capacitor.Plugins.Preferences.set({ key: "lyceum_mobile_library_state", value });
  return true;
})()`);
await cdp.eval("location.reload()").catch(() => undefined);
cdp.close();
await sleep(1000);
console.log(`Seeded ${books.length} books into ${PACKAGE}`);
