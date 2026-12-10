/**
 * Shared pieces of the optional Python bridge that runs a third-party
 * `kfxlib` checkout (KPF -> KFX assembly, KFX metadata edits, KFX covers).
 *
 * `kfxlib` was written as a plugin and imports a `constants` module from the
 * package of the application that normally hosts it. The bridge registers a
 * stub for that package before importing the library, so it runs standalone
 * with a private config directory. This is the only place that knows the
 * host package name; it goes away with the native KFX assembler.
 */
import fs from "node:fs";
import path from "node:path";

/** Default checkout location for development trees, relative to the app root. */
export const KFXLIB_DEV_CHECKOUT = path.join(".tmp", "kfx-output");

function hasKfxlib(rootPath: string) {
  return fs.existsSync(path.join(rootPath, "kfxlib", "yj_book.py"));
}

/**
 * Finds a directory containing `kfxlib/yj_book.py`: an explicit path, then
 * LYCEUM_KFXLIB_PATH / LYCEUM_KFX_OUTPUT_PLUGIN, then `.tmp/kfx-output` under
 * the given roots (never inside a packaged asar).
 */
export function findKfxlibRoot(explicitRoot?: string, roots: Array<string | undefined> = [process.cwd()]): string | null {
  const candidates = [
    explicitRoot,
    process.env.LYCEUM_KFXLIB_PATH,
    process.env.LYCEUM_KFX_OUTPUT_PLUGIN,
    ...roots
      .filter((root): root is string => Boolean(root) && !root!.includes("app.asar"))
      .map((root) => path.join(root, KFXLIB_DEV_CHECKOUT)),
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    const rootPath = path.resolve(candidate);
    if (hasKfxlib(rootPath)) return rootPath;
  }
  return null;
}

/**
 * Python prelude for every bridge script. Expects `payload` (a dict with
 * `configDir` and `kfxlibRoot`) to be defined before it; afterwards
 * `from kfxlib import ...` works.
 */
export const KFXLIB_PYTHON_PRELUDE = String.raw`
_host_package = "calibre"
_host = types.ModuleType(_host_package)
_host_constants = types.ModuleType(_host_package + ".constants")
_host_constants.config_dir = payload["configDir"]
sys.modules.setdefault(_host_package, _host)
sys.modules[_host_package + ".constants"] = _host_constants
sys.path.insert(0, payload["kfxlibRoot"])
`;
