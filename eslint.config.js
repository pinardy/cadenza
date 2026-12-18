import { registerHooks } from 'node:module';
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

// typescript-eslint needs TypeScript's JavaScript API, which TypeScript 7 (the project's `typescript`,
// a native compiler) no longer has: inside ESLint, `typescript` is TypeScript 6 (the `typescript6` alias).
registerHooks({
  resolve: (specifier, context, next) => next(specifier.replace(/^typescript(?=$|\/)/, 'typescript6'), context),
});
const { default: tseslint } = await import('typescript-eslint');

export default defineConfig(
  // .claude: agent worktrees (each a full checkout), which would otherwise be linted with this one.
  { ignores: ['dist', 'dev-dist', 'test-results', 'playwright-report', '.claude'] },
  js.configs.recommended,
  // Not type-aware: that doubled the time and mostly flagged needless type assertions and awaitless asyncs.
  tseslint.configs.recommended,
  {
    languageOptions: { globals: globals.browser },
    rules: {
      // tsc already reports unused code (noUnusedLocals, noUnusedParameters).
      '@typescript-eslint/no-unused-vars': 'off',
      // `a ? f() : g()` as a statement is a house idiom for key handlers.
      '@typescript-eslint/no-unused-expressions': ['error', { allowTernary: true, allowShortCircuit: true }],
      // Flags harmless initial values and the deliberate shortcut scaffold in useShortcuts.ts.
      'no-useless-assignment': 'off',
      // `let { score, ids } = …` where only `score` changes later.
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  {
    // Hooks live in components, src/ui and src/state; elsewhere `useHouse` or `useConcertClef` are plain functions.
    files: ['**/*.tsx', 'src/ui/**', 'src/state/**'],
    ...reactHooks.configs.flat['recommended-latest'],
    rules: {
      ...reactHooks.configs.flat['recommended-latest'].rules,
      // The React Compiler rules below assume the app is compiled by it (it is not); here they flag
      // deliberate patterns: the latest-value ref (`ref.current = x` in render), syncing state from
      // props or after an await in an effect, functions used in effects before their declaration,
      // and impure calls or module state in event handlers.
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/globals': 'off',
    },
  },
  {
    files: ['*.{js,ts}', 'scripts/**', 'e2e/**'],
    languageOptions: { globals: globals.node },
  },
);
