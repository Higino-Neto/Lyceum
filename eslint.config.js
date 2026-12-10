import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Only TypeScript is linted (as with the former `--ext ts,tsx`); build
    // output, the vendored PDF.js sources and plain JS scripts are not.
    ignores: [".claude/**", "dist/**", "dist-*/**", "release/**", "vendor/**", "**/*.{js,mjs,cjs}"],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      // Added to eslint:recommended in ESLint 10, never enforced here before;
      // the existing hits (29) are to be fixed before turning them on.
      "no-useless-assignment": "off",
      "preserve-caught-error": "off",
      // The two classic Rules of Hooks checks. The React Compiler rules that
      // eslint-plugin-react-hooks 7 adds to its presets are not enabled yet.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Context modules pair a Provider with its hook; listing the hooks keeps
      // the rule useful for every other file.
      "react-refresh/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
          allowExportNames: [
            "useAppSettings",
            "useAuth",
            "useOptionalAuth",
            "useConversionQueue",
            "useLibraryContext",
            "useOptionalLibraryContext",
            "useSelectedUsers",
            "useTabContext",
            "useFolderPreviewImages",
            "useFolderTreeDrag",
          ],
        },
      ],
      // A leading underscore marks a binding as intentionally unused
      // (destructuring rest, required callback parameters, stubs).
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // Entry point: rendered once, never hot-swapped.
    files: ["src/main.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    // Test doubles and mocks are typed loosely on purpose.
    files: ["**/*.test.ts", "**/*.test.tsx", "src/test/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
