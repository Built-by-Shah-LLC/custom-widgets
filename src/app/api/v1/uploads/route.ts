import { imageSignatureMatches } from '@/lib/review-image-storage';
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/db';
import { requireAdmin } from '@/lib/require-admin';

const BUCKET = 'widget-images';
const MAX_BYTES = 4 * 1024 * 1024; // Leave multipart overhead below the platform limit
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

// Accepts a multipart form with a single `file` field, stores it in the
// public widget-images bucket, and returns its public URL.
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const form = await request.formData();
  const file = form.get('file');

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Missing file' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'File too large', maxBytes: MAX_BYTES },
      { status: 413 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = [...ALLOWED_TYPES].find(type => imageSignatureMatches(bytes, type));
  if (!contentType) return NextResponse.json({ error: 'Unsupported image content' }, { status: 415 });
  const ext = contentType === 'image/jpeg' ? 'jpg' : contentType.slice(6);
  const path = `${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType,
    upsert: false,
    cacheControl: '31536000',
  });

  if (error) {
    return NextResponse.json(
      { error: 'Upload failed', message: error.message },
      { status: 500 }
    );
  }

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return NextResponse.json({ url: data.publicUrl }, { status: 201 });
}
