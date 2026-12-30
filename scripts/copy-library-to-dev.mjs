// Gives the development Lyceum a copy of the installed one's library:
//   node scripts/copy-library-to-dev.mjs
//
// Every book is copied, also the ones outside the library folder, and every
// path in the database is changed to the copy: nothing done in the development
// Lyceum reaches a real file. The account is not copied, so it cannot sync.
// The previous development profile is kept beside it as lyceum-dev.anterior.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
const real = process.env.LYCEUM_COPY_FROM || path.join(config, "lyceum");
const target = process.env.LYCEUM_DEV_USER_DATA || path.join(config, "lyceum-dev");
const work = `${target}.nova`;
const previous = `${target}.anterior`;
const FOLDERS = ["library", "web-papers", "thumbnails", "drive-thumbnails", "dictionaries", "dictionary-packs", "language-learning", "lyceum-packages"];

function isOpen(profile) {
  try {
    process.kill(Number(readlinkSync(path.join(profile, "SingletonLock")).split("-").pop()), 0);
    return true;
  } catch {
    return false;
  }
}

/** On Btrfs and XFS the copy shares its blocks with the original: no time, no space. */
function copy(from, to) {
  mkdirSync(path.dirname(to), { recursive: true });
  const result = spawnSync("cp", ["-a", "--reflink=auto", "-T", "--", from, to], { stdio: ["ignore", "ignore", "inherit"] });
  if (result.status !== 0) throw new Error(`Could not copy ${from}`);
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;

if (!existsSync(path.join(real, "app.db"))) throw new Error(`No library in ${real}`);
if (isOpen(target)) throw new Error("Close Lyceum Dev first.");
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

const source = new Database(path.join(real, "app.db"), { readonly: true });
await source.backup(path.join(work, "app.db"));
source.close();
for (const folder of FOLDERS) if (existsSync(path.join(real, folder))) copy(path.join(real, folder), path.join(work, folder));

const db = new Database(path.join(work, "app.db"));
db.pragma("foreign_keys = OFF");
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'documents_fts%'").pluck().all();
const has = (table) => tables.includes(table);

// Books that stay in other folders (Downloads, for example).
const outside = db.prepare("SELECT DISTINCT filePath FROM documents WHERE filePath IS NOT NULL").pluck().all()
  .filter((file) => path.isAbsolute(file) && !file.startsWith(`${real}/`));
for (const file of outside) if (existsSync(file) && statSync(file).isFile()) copy(file, path.join(work, "outside", file));
const watched = has("watch_folders") ? db.prepare("SELECT path FROM watch_folders").pluck().all().filter((folder) => !`${folder}/`.startsWith(`${real}/`)) : [];
for (const folder of watched) mkdirSync(path.join(work, "outside", folder), { recursive: true });

// Only the outermost folders, so that no path is changed twice.
const folders = [...new Set([...outside.map((file) => path.dirname(file)), ...watched])];
const roots = folders.filter((folder) => !folders.some((other) => other !== folder && `${folder}/`.startsWith(`${other}/`)));
// A mark takes the place of the new folder first: the new paths contain the old ones.
const MARK = "\u0001lyceum-dev\u0001";
db.transaction(() => {
  for (const table of tables) {
    for (const { name } of db.pragma(`table_info(${quote(table)})`)) {
      const column = quote(name);
      const change = (from, to) => db.prepare(`UPDATE ${quote(table)} SET ${column} = replace(${column}, ?, ?) WHERE typeof(${column}) = 'text' AND instr(${column}, ?) > 0`).run(from, to, from);
      const whole = (from, to) => db.prepare(`UPDATE ${quote(table)} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
      change(`${real}/`, `${MARK}/`);
      whole(real, MARK);
      for (const root of roots) {
        change(`${root}/`, `${MARK}/outside${root.replaceAll("/", "\u0002")}\u0002`);
        whole(root, `${MARK}/outside${root.replaceAll("/", "\u0002")}`);
      }
      change("\u0002", "/");
      change(MARK, target);
    }
  }
  // Rebuilt by the app when it starts.
  db.exec("DELETE FROM documents_fts");
})();
const lost = db.prepare("SELECT filePath FROM documents WHERE filePath IS NOT NULL").pluck().all().filter((file) => path.isAbsolute(file) && !file.startsWith(`${target}/`));
if (lost.length) throw new Error(`${lost.length} books still point to real files, for example ${lost[0]}`);
const books = db.prepare("SELECT count(*) FROM documents").pluck().get();
if (db.pragma("quick_check", { simple: true }) !== "ok") throw new Error("The copy of the database is damaged");
db.close();

for (const file of ["save-folders.json"]) {
  if (existsSync(path.join(real, file))) writeFileSync(path.join(work, file), readFileSync(path.join(real, file), "utf8").replaceAll(`${real}/`, `${target}/`));
}
if (existsSync(target)) {
  rmSync(previous, { recursive: true, force: true });
  renameSync(target, previous);
}
renameSync(work, target);
console.log(`Pronto: ${books} livros copiados para o Lyceum Dev (${target}).`);
