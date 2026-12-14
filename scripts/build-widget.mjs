#!/usr/bin/env node
import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes('--watch');
const publicDir = path.resolve(__dirname, '../public');
const bundlePath = path.join(publicDir, 'widget.js');
const manifestPath = path.join(publicDir, 'widget-manifest.json');

// The generated public/widget.js is served directly by the CDN. next.config.ts
// rewrites the stable API URL and historical hashed aliases to this file.
// We do not emit hashed copies: old pasted URLs must survive every deploy.

/**
 * Loads `.css?inline` imports as plain strings so the embed script can inject
 * styles into each Shadow DOM instance.
 */
const cssInlinePlugin = {
  name: 'css-inline',
  setup(build) {
    build.onResolve({ filter: /\.css\?inline$/ }, (args) => {
      const resolved = path.resolve(
        args.importer ? path.dirname(args.importer) : process.cwd(),
        args.path.replace(/\?inline$/, '')
      );
      return { path: resolved, namespace: 'css-inline' };
    });

    build.onLoad({ filter: /.*/, namespace: 'css-inline' }, async (args) => {
      const contents = await fs.readFile(args.path, 'utf8');
      return { contents, loader: 'text' };
    });
  },
};

const buildOptions = {
  entryPoints: [path.resolve(__dirname, '../src/embed.tsx')],
  bundle: true,
  outfile: bundlePath,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !watch,
  metafile: true,
  plugins: [cssInlinePlugin],
  logLevel: 'info',
  alias: {
    react: path.resolve(__dirname, '../src/embed/react-shim.ts'),
    'react/jsx-runtime': 'preact/jsx-runtime',
    'react/jsx-dev-runtime': 'preact/jsx-dev-runtime',
  },
};

async function writeStableManifest() {
  // Keep the historical manifest useful without publishing a build hash that
  // becomes stale after the next deployment. Consumers resolve the stable
  // file, which is covered by the same beforeFiles aliases as old snippets.
  await fs.writeFile(
    manifestPath,
    `${JSON.stringify({ file: 'widget.js' })}\n`,
    'utf8'
  );
}

const formOptions = { ...buildOptions, entryPoints: [path.resolve(__dirname, '../src/embed/form-renderer.tsx')], outfile: path.join(publicDir, 'form-widget.js') };
if (watch) {
  await writeStableManifest();
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  const formCtx = await esbuild.context(formOptions);
  await formCtx.watch();
  console.log('[custom-widgets] Watching for widget changes...');
} else {
  const result = await esbuild.build(buildOptions);
  await esbuild.build(formOptions);
  await writeStableManifest();
  const bytes = await fs.readFile(bundlePath);
  const largestInputs = Object.entries(result.metafile.inputs)
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 8)
    .map(([file, input]) => `${file}: ${input.bytes} B`);
  console.log(`[custom-widgets] Bundle sizes: ${bytes.length} B raw, ${gzipSync(bytes).length} B gzip, ${brotliCompressSync(bytes).length} B brotli`);
  console.log(`[custom-widgets] Largest source inputs:\n${largestInputs.join('\n')}`);
  console.log('[custom-widgets] Widget bundle written to public/widget.js');
}
