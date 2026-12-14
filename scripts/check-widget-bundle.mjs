#!/usr/bin/env node
import { stat } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { brotliCompressSync } from 'node:zlib';

const bundle = new URL('../public/widget.js', import.meta.url);

try {
  const file = await stat(bundle);
  if (!file.isFile() || file.size === 0) throw new Error('empty or not a file');
  const bytes = await readFile(bundle);
  const brotliBytes = brotliCompressSync(bytes).length;
  // Only the small lazy-form bridge enters review embeds. The renderer is
  // downloaded separately, exclusively on pages containing a form.
  if (bytes.length > 79_000 || brotliBytes > 23_500) {
    throw new Error(`bundle budget exceeded: ${bytes.length} B raw / ${brotliBytes} B brotli`);
  }
  const form = await readFile(new URL('../public/form-widget.js', import.meta.url));
  if (!form.length || form.length > 43_000 || brotliCompressSync(form).length > 14_000) throw new Error('form renderer budget exceeded');
} catch (error) {
  console.error(`Missing usable public/widget.js: ${error.message}`);
  process.exitCode = 1;
}
