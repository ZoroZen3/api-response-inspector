import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

// Folders that make up the UI-independent core. They must never import the
// VS Code API, React, or the extension/webview layers.
const coreFolders = [
  'api-client',
  'authentication',
  'collections',
  'environments',
  'response-inspector',
  'response-diff',
  'schema-validator',
  'openapi',
  'type-generator',
  'performance',
  'storage',
  'runner',
  'scripting',
  'monitoring',
  'reports',
  'shared',
];

export default tseslint.config(
  {
    // .github/modernize is created by another tool and is not part of this project.
    ignores: ['dist/**', 'out/**', 'node_modules/**', '.vscode-test/**', '*.vsix', 'coverage/**', '.github/modernize/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'no-console': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: coreFolders.map((f) => `src/${f}/**/*.ts`),
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'Core modules must not depend on the VS Code API.' },
            { name: 'react', message: 'Core modules must not depend on React.' },
          ],
          patterns: [
            { group: ['**/extension/**', '**/webview/**'], message: 'Core modules must not import UI layers.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'Shared code runs in the webview too.' },
            { name: 'react', message: 'Shared code must not depend on React.' },
          ],
          patterns: [
            { group: ['node:*'], message: 'Shared code runs in the webview; Node built-ins are not available.' },
            { group: ['**/extension/**', '**/webview/**'], message: 'Shared code must not import UI layers.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/webview/**/*.{ts,tsx}', 'tests/webview/**/*.ts'],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  {
    // Tests poke into dynamic JSON fixtures; `any` keeps those lookups readable.
    files: ['tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    files: ['scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
);
