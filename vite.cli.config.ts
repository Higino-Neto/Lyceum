/**
 * Build of the `lyceum` command line: an ESM bundle for Node (>= 20) at
 * dist-cli/lyceum.js. Pure-JS dependencies are bundled, like the Electron
 * main build; native and large runtime packages stay external and load from
 * node_modules (the app's own node_modules inside the packaged Lyceum), so the
 * list below must match the external list in vite.config.ts.
 */
import { defineConfig } from "vite";
import path from "node:path";
import { readFileSync } from "node:fs";

const packageJson = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as { version: string };
/** Loaded from node_modules at runtime (native binaries or packages kept out of bundles). */
export const CLI_EXTERNALS = [
  "better-sqlite3",
  "bindings",
  "adm-zip",
  "jsdom",
  "nodemailer",
  "@napi-rs/canvas",
  "sharp",
  "pdfjs-dist",
  "electron",
];

const optionalCanvasStub = path.resolve(__dirname, "scripts/shims/canvas-optional.cjs");

export default defineConfig({
  configFile: false,
  publicDir: false,
  define: {
    __LYCEUM_VERSION__: JSON.stringify(packageJson.version),
  },
  resolve: {
    alias: {
      canvas: optionalCanvasStub,
    },
  },
  ssr: {
    target: "node",
    noExternal: true,
    external: CLI_EXTERNALS,
  },
  build: {
    ssr: "src/cli/bin.ts",
    outDir: "dist-cli",
    emptyOutDir: true,
    target: "node20",
    sourcemap: false,
    minify: false,
    reportCompressedSize: false,
    rolldownOptions: {
      external: (id) => CLI_EXTERNALS.some((name) => id === name || id.startsWith(`${name}/`)),
      output: {
        format: "es",
        entryFileNames: "lyceum.js",
        chunkFileNames: "chunks/[name]-[hash].js",
        banner: "#!/usr/bin/env node",
      },
    },
  },
});
