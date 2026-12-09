// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // `vendor/` is verbatim third-party source (see its README) — linting it only produces
    // findings we can't act on without forking the copy we deliberately keep re-syncable.
    ignores: ['dist/*', 'vendor/*'],
  },
  {
    // Preview Metro configs run as CommonJS in Node, where __dirname is provided.
    files: ['scripts/**/metro.config.cjs'],
    languageOptions: { globals: { __dirname: 'readonly' } },
  },
  {
    // An `.android` file is the Android implementation, so it has no SwiftUI to import. Metro
    // points `@expo/ui/swift-ui` at the generic fallback in `shims/swift-ui`, and its subpaths
    // are not redirected at all. `/modifiers` is plain JavaScript and works on both.
    files: ['**/*.android.ts', '**/*.android.tsx'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@expo/ui/swift-ui(?!/modifiers$)(/|$)',
              allowTypeImports: true,
              message:
                'SwiftUI is iOS only. Draw the Android control with React Native or Compose.',
            },
          ],
        },
      ],
    },
  },
  {
    // eslint-config-expo@56 ships the new eslint-plugin-react-hooks rules at ERROR. Four of them
    // flag deliberate, load-bearing patterns used throughout this app — the `ref.current = state`
    // latest-value mirror, and resetting local state in an effect on a prop change — not bugs. On
    // a codebase adopting lint for the first time they'd paint 60+ files red and fail every run.
    // Kept as warnings so the signal stays visible without making `expo lint` unusable as a gate;
    // revisit case by case rather than silencing the whole family.
    rules: {
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
]);
