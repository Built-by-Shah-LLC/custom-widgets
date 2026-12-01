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
  if (bytes.length > 76_000 || brotliBytes > 23_000) {
    throw new Error(`bundle budget exceeded: ${bytes.length} B raw / ${brotliBytes} B brotli`);
  }
} catch (error) {
  console.error(`Missing usable public/widget.js: ${error.message}`);
  process.exitCode = 1;
}
