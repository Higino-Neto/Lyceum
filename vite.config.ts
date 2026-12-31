/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import path from "node:path";
import { execFileSync } from "node:child_process";
import electron from "vite-plugin-electron/simple";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

import { splitTests } from "./scripts/test-projects.mjs";
import { sourceFingerprint } from "./electron/services/source-fingerprint";

const optionalCanvasStub = path.resolve(__dirname, "scripts/shims/canvas-optional.cjs");
const browserEvents = path.resolve(__dirname, "node_modules/events/events.js");
const isLegacyWindowsBuild = process.env.LYCEUM_LEGACY_WINDOWS === "1";
const rendererTarget = isLegacyWindowsBuild ? "chrome108" : "es2022";
const electronTarget = isLegacyWindowsBuild ? "node16.17" : "node20";
// Electron 22 (the Windows 7/8/8.1 runtime) can only load a CommonJS main
// entry; ESM support landed in Electron 28. Root package.json is "type":
// "module", so the Legacy build emits a nested dist-electron/package.json that
// marks the bundled main process files as CommonJS instead of renaming them.
const electronMainOutput = isLegacyWindowsBuild
  ? [
      {
        format: "cjs" as const,
        // import() of a package cannot read app.asar on Electron 22; require() can.
        dynamicImportInCjs: false,
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    ]
  : {
      entryFileNames: "[name].js",
      chunkFileNames: "chunks/[name].js",
      assetFileNames: "assets/[name][extname]",
    };

function legacyCommonJsPackagePlugin(): Plugin {
  return {
    name: "lyceum-legacy-commonjs-package",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "package.json",
        source: `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`,
      });
    },
  };
}

function pdfjsOverlayDevPlugin(): Plugin {
  const overlayDir = path.resolve(__dirname, "resources/pdfjs-viewer");
  const coreDir = path.resolve(__dirname, "src/core/pdf-reader-core");
  const isInside = (file: string, directory: string) => {
    const relative = path.relative(directory, file);
    return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  };

  return {
    name: "lyceum-pdfjs-overlay-dev",
    apply: "serve",
    configureServer(server) {
      server.watcher.add([overlayDir, coreDir]);
      let refreshTimer: ReturnType<typeof setTimeout> | undefined;
      let coreBuildTimer: ReturnType<typeof setTimeout> | undefined;
      let suppressGeneratedCoreUntil = 0;
      const generatedCore = path.join(overlayDir, "lyceum-core.mjs");
      const refresh = () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          server.ws.send({ type: "custom", event: "lyceum:pdfjs-overlay-changed" });
        }, 150);
      };

      server.watcher.on("all", (event, file) => {
        if (!["add", "change", "unlink"].includes(event)) return;
        if (isInside(file, coreDir)) {
          clearTimeout(coreBuildTimer);
          coreBuildTimer = setTimeout(() => {
            try {
              suppressGeneratedCoreUntil = Date.now() + 1000;
              execFileSync(process.execPath, ["scripts/build-lyceum-core.mjs"], {
                cwd: __dirname,
                stdio: "inherit",
              });
              refresh();
            } catch (error) {
              server.config.logger.error(`[lyceum-pdfjs] Could not rebuild viewer core: ${String(error)}`);
            }
          }, 150);
        } else if (isInside(file, overlayDir)) {
          if (file === generatedCore && Date.now() < suppressGeneratedCoreUntil) return;
          refresh();
        }
      });
    },
  };
}

const tests = splitTests(__dirname);
// Set by the weekly workflow, to find tests that lean on each other.
const testOrder = process.env.LYCEUM_TEST_ORDER;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    pdfjsOverlayDevPlugin(),
    electron({
      main: {
        entry: {
          main: "electron/main.ts",
          "workers/processing.worker": "electron/workers/processing.worker.ts",
        },
        vite: {
          plugins: isLegacyWindowsBuild ? [legacyCommonJsPackagePlugin()] : [],
          // What this app was built from, to know when a source folder has something new.
          define: { __LYCEUM_SOURCE__: JSON.stringify(sourceFingerprint(__dirname)) },
          resolve: {
            alias: {
              canvas: optionalCanvasStub,
            },
          },
          build: {
            target: electronTarget,
            // Never empty: in dev every main rebuild would wipe preload.cjs
            // (built separately), leaving window.api undefined. `prebuild`
            // (scripts/clean-build.mjs) already cleans dist-electron.
            emptyOutDir: false,
            sourcemap: false,
            rolldownOptions: {
              external: [
                "better-sqlite3",
                "bindings",
                "adm-zip",
                "jsdom",
                "nodemailer",
                "nodemailer/lib/mail-composer",
                "@napi-rs/canvas",
                // Native module: loaded from the packaged node_modules (see
                // asarUnpack) so its JS always matches its libvips binary.
                "sharp",
                // Only an ES module, which require() does not take: Legacy bundles it.
                ...(isLegacyWindowsBuild ? [] : ["pdfjs-dist/legacy/build/pdf.mjs"]),
              ],
              output: electronMainOutput,
            },
            commonjsOptions: {
              ignoreDynamicRequires: true,
            },
          },
        },
      },
      preload: {
        input: path.join(__dirname, "electron/preload.ts"),
        vite: {
          build: {
            target: electronTarget,
            emptyOutDir: false,
            rolldownOptions: {
              output: {
                entryFileNames: "preload.cjs",
                format: "cjs",
              },
            },
          },
        },
      },
      renderer:
        process.env.NODE_ENV === "test"
          ? undefined
          : {},
    }),
  ],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(process.env.npm_package_version || "1.0.0"),
    global: "globalThis",
  },
  optimizeDeps: {
    entries: ["index.html"],
    exclude: ["crypto"],
    include: ["events", "graphology", "graphology-layout-forceatlas2", "sigma"],
  },
  build: {
    sourcemap: false,
    target: rendererTarget,
    rolldownOptions: {
      output: {
        // A group also takes the dependencies of what it matches, so React has
        // to be claimed first: it used to end up inside "charts", and every
        // window then loaded 600 KB of charting code just to get React.
        codeSplitting: {
          groups: [
            { name: "react-core", test: /node_modules[\\/](react|react-dom|scheduler|use-sync-external-store)[\\/]/, priority: 30 },
            { name: "reader-pdf", test: /node_modules[\\/].*pdfjs-dist/, priority: 20 },
            { name: "reader-epub", test: /node_modules[\\/].*epubjs/, priority: 20 },
            { name: "supabase", test: /node_modules[\\/].*@supabase/, priority: 20 },
            { name: "react-vendor", test: /node_modules[\\/].*react/, priority: 15 },
            { name: "ui-motion", test: /node_modules[\\/].*motion/, priority: 10 },
            { name: "charts", test: /node_modules[\\/](recharts|d3-)/, priority: 5 },
          ],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      canvas: optionalCanvasStub,
      crypto: "node:crypto",
      events: browserEvents,
    },
  },
  test: {
    globals: true,
    // Most suites are pure logic and run in plain Node. React components
    // (*.tsx) get jsdom here; a .ts suite that needs a DOM opts in with a
    // `// @vitest-environment jsdom` comment on its first line.
    setupFiles: ["./src/test/setup.ts"],
    pool: "forks",
    sequence: { shuffle: { files: testOrder === "shuffled" } },
    // On CI a skipped test fails the run unless its file is on the reporter's list.
    ...(process.env.CI
      ? { reporters: ["default", ...(process.env.GITHUB_ACTIONS ? ["github-actions"] : []), "./scripts/vitest-no-silent-skips.mjs"] }
      : {}),
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: tests.shared,
          isolate: testOrder === "isolated",
        },
      },
      {
        extends: true,
        test: {
          // Files that would leave something behind for the next one.
          name: "apart",
          environment: "node",
          include: tests.apart,
        },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: ["src/**/*.{test,spec}.tsx", "electron/**/*.{test,spec}.tsx"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
    },
  },
});
