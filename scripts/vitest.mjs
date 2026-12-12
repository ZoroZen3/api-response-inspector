// Starts Vitest with the given arguments (used by `npm test`).
//
// On Windows, starting Vitest from a working directory with a lower-case drive
// letter ("d:\project", as VS Code's terminal can open it) makes it load a
// second copy of itself. Every test file then fails with "Cannot read
// properties of undefined (reading 'config')" or "Vitest failed to find the
// runner". Starting it from the same folder spelled with an upper-case drive
// letter avoids that. On other platforms this changes nothing.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform === 'win32' && /^[a-z]:/.test(root)) root = root.charAt(0).toUpperCase() + root.slice(1);

const result = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
