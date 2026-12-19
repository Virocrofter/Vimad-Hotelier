import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['dist', 'node_modules']),
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    extends: [
      js.configs.recommended,
      // React-Compiler diagnostics swept clean 2026-11-27 (89 findings cleared across
      // 8 batches). Compiler rules live in the js/jsx-scoped block below; the two
      // classic rules stay explicit here for every file type.
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      'no-unused-vars': 'off',
      'no-undef': 'error',
      'no-useless-assignment': 'error',
      'react-refresh/only-export-components': 'warn',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      // A2 §3.4: one animation library. motion/react is the successor API;
      // framer-motion was removed from apps/web in F4-02.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['framer-motion', 'framer-motion/*'],
              message: 'A2 §3.4: import from motion/react — framer-motion was removed (F4-02).',
            },
          ],
        },
      ],
      // A2 §3.2: no raw hex colours in JSX props or style objects.
      // Use design tokens (src/styles/generated/tokens.ts / var(--...)) or Tailwind.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute > Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
          message:
            'A2 §3.2: raw hex colour in a JSX prop — use a design token or Tailwind utility.',
        },
        {
          selector:
            'Property[key.name=/^(color|background|backgroundColor|borderColor|borderTopColor|borderRightColor|borderBottomColor|borderLeftColor|fill|stroke|outlineColor|caretColor)$/] > Literal[value=/^#[0-9a-fA-F]{3,8}$/]',
          message: 'A2 §3.2: raw hex colour in a style object — use a design token.',
        },
      ],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.json',
      },
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // React-Compiler diagnostics — swept clean 2026-11-27. incompatible-library and
    // invariant are deliberately NOT enabled (filed: compilation-skipped warnings /
    // compiler-internal, not fixable by us).
    files: ['**/*.{js,jsx}'],
    rules: {
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/set-state-in-render': 'error',
      'react-hooks/no-deriving-state-in-effects': 'error',
      'react-hooks/immutability': 'error',
      'react-hooks/purity': 'error',
      'react-hooks/refs': 'error',
      'react-hooks/exhaustive-effect-dependencies': 'error',
      'react-hooks/memo-dependencies': 'error',
      'react-hooks/preserve-manual-memoization': 'error',
      'react-hooks/unsupported-syntax': 'error',
      'react-hooks/static-components': 'error',
      'react-hooks/capitalized-calls': 'error',
      'react-hooks/component-hook-factories': 'error',
      'react-hooks/error-boundaries': 'error',
      'react-hooks/void-use-memo': 'error',
      'react-hooks/use-memo': 'error',
    },
  },
  {
    // A2 §3.2 named allowlist — hex is legitimate in these files:
    // generated token output; stored email templates (moved server-side in §9/F11-01);
    // the self-contained booking widget (pending gen-widget-theme.mjs, §3.2).
    files: [
      // --- hex-legitimate ---
      'src/styles/generated/**', // generated token output
      'public/vimad-booking.js', // self-contained widget (gen-widget-theme.mjs, §3.2)
      // --- grandfathered: first enforcement run found 122 pre-existing sites (F4-03).
      // Each owning batch removes its entry when it rewrites the surface:
      'src/app/marketing/**', // F11-04 marketing rebuild (mk-tokens)
      'src/app/admin/**', // F11-01 admin rebuild (incl. settings/data.js templates)
      'src/app/app/marketing/**', // Round 11 marketing-prototype disposition
      'src/app/demo-access/**', // F11-01/G10 demo-access rebuild
      'src/components/demo-tour.jsx', // Round 11 tour rebuild
      'src/components/room-plan/**', // F6-03 tape chart (state-token block colours)
      'src/lib/theme-config.ts', // F5/F11-02a chart theme -> designTokens
      'src/router.tsx', // F4-04 (NEXT BATCH) — 2 sites
      'src/app/app/ar/page.jsx', // Round 9
      'src/app/app/chain-dashboard/page.jsx', // Round 10 chain proof
      'src/app/app/chain-loyalty/page.jsx', // Round 10 chain proof
      'src/app/app/loyalty/page.jsx', // Round 10 loyalty ledger
    ],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
]);
