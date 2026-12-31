import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const failures = [];

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function walk(relativeDirectory) {
  const absoluteDirectory = path.join(root, relativeDirectory);
  if (!fs.existsSync(absoluteDirectory)) return [];
  return fs.readdirSync(absoluteDirectory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = path.join(relativeDirectory, entry.name);
    return entry.isDirectory() ? walk(relativePath) : [relativePath];
  });
}

const sourceFiles = walk("src").filter((file) => /\.(ts|tsx)$/.test(file));
for (const file of sourceFiles) {
  const contents = read(file);
  if (/from\s+["']electron["']|require\(["']electron["']\)/.test(contents)) {
    failures.push(`${file}: renderer code must not import Electron directly`);
  }
}

for (const file of walk("src/core").filter((entry) => /\.(ts|tsx)$/.test(entry))) {
  const contents = read(file);
  if (/from\s+["'](?:react|electron|@supabase\/)/.test(contents)) {
    failures.push(`${file}: core modules must remain framework-independent`);
  }
}

for (const file of walk("src/features").filter((entry) => /\.(ts|tsx)$/.test(entry))) {
  const contents = read(file);
  if (/from\s+["'][^"']*pages\//.test(contents)) {
    failures.push(`${file}: feature modules must not depend on page components`);
  }
}

for (const file of walk("electron/infrastructure").filter((entry) => /\.(ts|tsx)$/.test(entry))) {
  const contents = read(file);
  if (/from\s+["'][^"']*(?:local-database|\/main|\/handlers\/)["']/.test(contents)) {
    failures.push(`${file}: infrastructure must not depend on the database facade, main entry, or IPC handlers`);
  }
}

const preload = read("electron/preload.ts");
const envDeclaration = read("electron/electron-env.d.ts");
if (!preload.includes("export type LyceumApi = typeof api")) {
  failures.push("electron/preload.ts: Window.api must be derived from the bridge implementation");
}
if (!envDeclaration.includes('import("./preload").LyceumApi')) {
  failures.push("electron/electron-env.d.ts: use the preload contract instead of a handwritten copy");
}
if (/\[key:\s*string\]\s*:\s*any/.test(envDeclaration)) {
  failures.push("Window.api must not contain an any-valued index signature");
}

const allHandlerChannels = walk("electron")
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .flatMap((file) => [...read(file).matchAll(/ipcMain\.handle\(\s*["'`]([^"'`]+)/g)].map((match) => match[1]));
const handlerChannels = new Set(allHandlerChannels);
if (handlerChannels.size !== allHandlerChannels.length) {
  failures.push("Electron IPC channels must be registered exactly once");
}
const invokedChannels = new Set(
  [...preload.matchAll(/(?:ipcRenderer\.invoke|\binvoke(?:<[^>]+>)?)\(\s*["'`]([^"'`]+)/g)]
    .map((match) => match[1]),
);
for (const channel of invokedChannels) {
  if (!handlerChannels.has(channel)) {
    failures.push(`IPC channel ${channel} is exposed by preload but has no handler`);
  }
}
// Every handler is one more thing the page may ask of the main process: none stays without a caller.
for (const channel of handlerChannels) {
  if (!preload.includes(`"${channel}"`)) {
    failures.push(`IPC channel ${channel} has a handler but the bridge never calls it`);
  }
}
const isTest = (file) => /\.test\.|[\\/]test[\\/]/.test(file);
const rendererWords = new Set(sourceFiles.filter((file) => !isTest(file)).flatMap((file) => read(file).match(/\w+/g) ?? []));
const bridge = preload.slice(preload.indexOf("const api = "));
for (const [, method] of bridge.matchAll(/^ {2}(\w+)(?::|\()/gm)) {
  if (!rendererWords.has(method)) failures.push(`window.api.${method} is not used by the interface`);
}

for (const file of walk("src/components").filter((entry) => /\.(ts|tsx)$/.test(entry) && !isTest(entry))) {
  if (/from\s+["'][^"']*pages\//.test(read(file))) {
    failures.push(`${file}: shared components must not depend on page components`);
  }
}

// Files that import each other in a circle load in an order nobody chose.
// Types are left out: they are gone when the program runs.
const ALLOWED_CYCLES = new Set([
  // A drawing or a table holds paragraphs, which hold drawings and tables.
  "src/lib/lyceum/docx/drawing.ts src/lib/lyceum/docx/render.ts src/lib/lyceum/docx/table.ts",
]);
const modules = [...sourceFiles, ...walk("electron")]
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".d.ts") && !isTest(file))
  .map((file) => file.replaceAll("\\", "/"));
const known = new Set(modules);

function importsOf(file) {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, false, kind);
  return tree.statements.flatMap((statement) => {
    const isImport = ts.isImportDeclaration(statement);
    if (!isImport && !ts.isExportDeclaration(statement)) return [];
    const clause = isImport ? statement.importClause : statement;
    if (clause?.isTypeOnly || !statement.moduleSpecifier?.text.startsWith(".")) return [];
    const names = isImport && !clause?.name ? clause?.namedBindings?.elements : undefined;
    if (names?.length && names.every((name) => name.isTypeOnly)) return [];
    const base = path.posix.join(path.posix.dirname(file), statement.moduleSpecifier.text);
    const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((option) => known.has(option));
    return found ? [found] : [];
  });
}

const graph = new Map(modules.map((file) => [file, importsOf(file)]));
const order = new Map();
const lowest = new Map();
const open = [];
function visit(file) {
  order.set(file, order.size);
  lowest.set(file, order.get(file));
  open.push(file);
  for (const next of graph.get(file)) {
    if (!order.has(next)) visit(next);
    if (open.includes(next)) lowest.set(file, Math.min(lowest.get(file), lowest.get(next)));
  }
  if (lowest.get(file) !== order.get(file)) return;
  const circle = open.splice(open.indexOf(file)).sort();
  if (circle.length > 1 && !ALLOWED_CYCLES.has(circle.join(" "))) {
    failures.push(`files that import each other in a circle: ${circle.join(", ")}`);
  }
}
for (const file of modules) if (!order.has(file)) visit(file);

if (failures.length > 0) {
  console.error("Architecture checks failed:\n" + failures.map((failure) => `- ${failure}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Architecture checks passed (${handlerChannels.size} handlers, ${invokedChannels.size} invokes).`);
}
