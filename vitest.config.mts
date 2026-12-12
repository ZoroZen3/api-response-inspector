import { defineConfig } from 'vitest/config';

// Run tests through `npm test` (scripts/vitest.mjs), not `npx vitest`: on
// Windows the wrapper avoids a failure caused by a lower-case drive letter.
export default defineConfig({
  test: {
    testTimeout: 20000,
    projects: [
      {
        test: {
          name: 'core',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          // Webview logic (highlighting, search, tree flattening, editing helpers)
          // is pure TypeScript, so it runs without a DOM.
          name: 'webview',
          include: ['tests/webview/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});
