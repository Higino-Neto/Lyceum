module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
  ],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh'],
  rules: {
    // Context modules pair a Provider with its hook; listing the hooks keeps
    // the rule useful for every other file.
    'react-refresh/only-export-components': [
      'warn',
      {
        allowConstantExport: true,
        allowExportNames: [
          'useAppSettings',
          'useAuth',
          'useOptionalAuth',
          'useConversionQueue',
          'useLibraryContext',
          'useOptionalLibraryContext',
          'useSelectedUsers',
          'useTabContext',
          'useFolderPreviewImages',
          'useFolderTreeDrag',
        ],
      },
    ],
    // A leading underscore marks a binding as intentionally unused
    // (destructuring rest, required callback parameters, stubs).
    '@typescript-eslint/no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
        destructuredArrayIgnorePattern: '^_',
        ignoreRestSiblings: true,
      },
    ],
  },
  overrides: [
    {
      // Entry point: rendered once, never hot-swapped.
      files: ['src/main.tsx'],
      rules: { 'react-refresh/only-export-components': 'off' },
    },
    {
      // Test doubles and mocks are typed loosely on purpose.
      files: ['**/*.test.ts', '**/*.test.tsx', 'src/test/**/*.{ts,tsx}'],
      rules: {
        '@typescript-eslint/no-explicit-any': 'off',
      },
    },
  ],
}
