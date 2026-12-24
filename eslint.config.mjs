// Root ESLint config: repository tooling (scripts/) and the shared packages (packages/). The apps have
// their own configs: apps/web (Next 16, `pnpm -C apps/web lint`) and apps/mobile (Expo,
// `pnpm -C apps/mobile lint`); the root `pnpm lint` runs all three (CI-02).
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const unusedVars = ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }];

export default [
    {
        ignores: [
            '**/node_modules/**',
            '**/.next/**',
            '**/dist/**',
            '**/build/**',
            '**/out/**',
            '**/.turbo/**',
            '**/.vercel/**',
            '**/coverage/**',
            '**/*.log',
            'apps/**',
            'docs/**',
            'supabase/**',
            // Dated one-off scripts of the closed WEB verification campaign: evidence, not maintained code.
            'scripts/closure-*',
            'scripts/web-evidence-audit.mjs',
        ],
    },
    {
        files: ['**/*.{js,mjs,cjs}'],
        ...js.configs.recommended,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.node },
        },
        rules: {
            ...js.configs.recommended.rules,
            'no-unused-vars': unusedVars,
        },
    },
    {
        files: ['**/*.{js,cjs}'],
        languageOptions: { sourceType: 'commonjs' },
    },
    ...tseslint.configs.recommended.map((config) => ({ ...config, files: ['packages/**/*.{ts,tsx}'] })),
    {
        files: ['packages/**/*.{ts,tsx}'],
        rules: {
            '@typescript-eslint/no-unused-vars': unusedVars,
            // Shared client code logs through @shared-client/log, which masks personal data.
            'no-console': 'error',
        },
    },
    {
        // Jest globals in the packages' tests and setup files.
        files: ['packages/**/*.test.{ts,tsx,js,cjs,mjs}', 'packages/**/__tests__/**', 'packages/**/jest.setup.*'],
        languageOptions: { globals: { ...globals.jest } },
    },
];
