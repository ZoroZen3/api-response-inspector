// Build script: bundles the extension host code, the webview app and the
// Tailwind stylesheet. Usage:
//   node scripts/build.mjs               development build
//   node scripts/build.mjs --production  minified build, no source maps
//   node scripts/build.mjs --watch       rebuild on change
//   node scripts/build.mjs --integration also bundle integration tests
import * as esbuild from 'esbuild';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readdirSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const production = args.has('--production');
const watch = args.has('--watch');
const integration = args.has('--integration') || process.env.npm_lifecycle_event === 'test:integration';
const require = createRequire(import.meta.url);

/** @type {esbuild.Plugin} */
const reportPlugin = {
  name: 'report',
  setup(build) {
    // The "[watch] build …" lines let the $esbuild-watch problem matcher
    // (connor4312.esbuild-problem-matchers) track background rebuilds.
    if (watch) build.onStart(() => console.log('[watch] build started'));
    build.onEnd((result) => {
      const name = build.initialOptions.outfile ?? build.initialOptions.outdir;
      if (result.errors.length > 0) {
        console.error(`✗ ${path.relative(root, name)}: ${result.errors.length} error(s)`);
      } else {
        console.log(`✓ ${path.relative(root, name)}`);
      }
      if (watch) console.log('[watch] build finished');
    });
  },
};

const shared = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'linked',
  logLevel: 'warning',
  plugins: [reportPlugin],
  absWorkingDir: root,
};

/** @type {esbuild.BuildOptions} */
const extensionOptions = {
  ...shared,
  entryPoints: ['src/extension/extension.ts'],
  outfile: 'dist/extension.js',
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  mainFields: ['module', 'main'],
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
};

/** @type {esbuild.BuildOptions} */
const webviewOptions = {
  ...shared,
  entryPoints: ['src/webview/main.tsx'],
  outfile: 'dist/webview.js',
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
};

function integrationOptions() {
  const dir = path.join(root, 'tests', 'integration');
  const entries = readdirSync(dir)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join('tests', 'integration', f));
  return {
    ...shared,
    entryPoints: entries,
    outdir: 'out/integration',
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['vscode', 'mocha'],
    sourcemap: 'inline',
    minify: false,
  };
}

function runTailwind() {
  const cli = path.join(path.dirname(require.resolve('@tailwindcss/cli/package.json')), 'dist', 'index.mjs');
  const cliArgs = [cli, '-i', 'src/webview/styles.css', '-o', 'dist/webview.css'];
  if (production) cliArgs.push('--minify');
  if (watch) cliArgs.push('--watch');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, cliArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => {
      const text = d.toString();
      stderr += text;
      if (watch) process.stderr.write(text);
    });
    if (watch) {
      resolve(child);
      return;
    }
    child.on('exit', (code) => {
      if (code === 0) {
        console.log('✓ dist/webview.css');
        resolve(child);
      } else {
        reject(new Error(`Tailwind failed with exit code ${code}\n${stderr}`));
      }
    });
  });
}

async function main() {
  if (!watch) {
    rmSync(path.join(root, 'dist'), { recursive: true, force: true });
  }
  mkdirSync(path.join(root, 'dist'), { recursive: true });

  const configs = [extensionOptions, webviewOptions];
  if (integration) configs.push(integrationOptions());

  if (watch) {
    for (const config of configs) {
      const ctx = await esbuild.context(config);
      await ctx.watch();
    }
    await runTailwind();
    console.log('Watching for changes…');
    return;
  }

  await Promise.all([...configs.map((c) => esbuild.build(c)), runTailwind()]);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
