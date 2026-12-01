#!/usr/bin/env node
// Exact-scope, one-widget production pilot. Defaults to read-only preparation.
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

config({ path: process.env.BBS_ENV_FILE ?? '.env.local', quiet: true });

const ID = '6b2df352-be3c-48fa-8a8b-9b454b9a255d';
const EXPECTED = {
  before: 'https://stdhjzpwhiaoouotbimv.supabase.co/storage/v1/object/public/widget-images/c9f8d928-d137-48cb-8b9d-14660b0f35c5.png',
  after: 'https://stdhjzpwhiaoouotbimv.supabase.co/storage/v1/object/public/widget-images/390110a7-0dc4-49f8-9e77-c86de7697707.png',
};
const apply = process.argv.includes('--apply');
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('Production Supabase credentials are required');
}
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const { data: row, error: readError } = await db.from('before_after_widgets')
  .select('id,name,before_image_url,after_image_url').eq('id', ID).single();
if (readError || !row) throw readError ?? new Error('Widget not found');
if (row.before_image_url !== EXPECTED.before || row.after_image_url !== EXPECTED.after) {
  throw new Error('Pilot image URLs changed; refusing to update');
}

const images = {};
for (const side of ['before', 'after']) {
  const response = await fetch(EXPECTED[side], { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${side} original unavailable: ${response.status}`);
  const original = Buffer.from(await response.arrayBuffer());
  const metadata = await sharp(original).metadata();
  if (metadata.format !== 'png' || metadata.pages > 1) throw new Error(`${side} is not a static PNG`);
  const candidate = await sharp(original).rotate()
    .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 5 }).toBuffer();
  const next = await sharp(candidate).metadata();
  if (candidate.length >= original.length || candidate.length > 4 * 1024 * 1024 ||
      next.width !== metadata.width || next.height !== metadata.height) {
    throw new Error(`${side} conversion failed size/dimension checks`);
  }
  const hash = createHash('sha256').update(candidate).digest('hex').slice(0, 16);
  const key = `dev-204/${ID}/${side}-${hash}.webp`;
  images[side] = { originalBytes: original.length, candidateBytes: candidate.length,
    width: next.width, height: next.height, key, candidate };
}

const summary = Object.fromEntries(Object.entries(images).map(([side, image]) =>
  [side, { originalBytes: image.originalBytes, candidateBytes: image.candidateBytes,
    width: image.width, height: image.height, key: image.key }]));
console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', id: ID, name: row.name, summary }));
if (!apply) process.exit(0);

const urls = {};
for (const side of ['before', 'after']) {
  const image = images[side];
  const { error } = await db.storage.from('widget-images').upload(image.key, image.candidate,
    { contentType: 'image/webp', upsert: false, cacheControl: '31536000' });
  if (error) throw new Error(`${side} upload failed: ${error.message}`);
  const url = db.storage.from('widget-images').getPublicUrl(image.key).data.publicUrl;
  const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(30000) });
  if (!response.ok || Number(response.headers.get('content-length')) !== image.candidateBytes) {
    throw new Error(`${side} uploaded image did not verify`);
  }
  urls[side] = url;
}

const { data: updated, error: updateError } = await db.from('before_after_widgets')
  .update({ before_image_url: urls.before, after_image_url: urls.after })
  .eq('id', ID).eq('before_image_url', EXPECTED.before).eq('after_image_url', EXPECTED.after)
  .select('id,before_image_url,after_image_url').single();
if (updateError || !updated) throw updateError ?? new Error('Conditional widget update failed');
const receipt = { id: ID, clientPage: 'https://online.autoworxcollisioncenter.com/main',
  oldUrls: EXPECTED, newUrls: urls, summary };
await writeFile('dev-204-pilot-receipt.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ updatedId: updated.id, receipt: 'dev-204-pilot-receipt.json', newUrls: urls }));
