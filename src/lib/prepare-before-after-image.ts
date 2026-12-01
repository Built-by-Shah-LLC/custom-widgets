const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_ENCODED_BYTES = 4 * 1024 * 1024;
const MAX_EDGE = 2000;

export type PreparedImage = {
  file: File;
  converted: boolean;
  width?: number;
  height?: number;
};

function isAnimatedPng(bytes: Uint8Array): boolean {
  // APNG's animation control chunk precedes the first image-data chunk.
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    offset += size + 12;
  }
  return false;
}

function isAnimatedWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 21 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP' &&
    String.fromCharCode(...bytes.subarray(12, 16)) === 'VP8X' &&
    (bytes[20] & 0x02) !== 0;
}

function originalOrError(file: File): PreparedImage {
  if (file.size <= MAX_UPLOAD_BYTES) return { file, converted: false };
  throw new Error('This image cannot be prepared within the 5 MB upload limit.');
}

function encodeWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
}

export async function prepareBeforeAfterImage(file: File): Promise<PreparedImage> {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) {
    throw new Error('Unsupported image type.');
  }

  // Keep animation intact. AVIF may contain animation and is already compressed.
  if (file.type === 'image/gif' || file.type === 'image/avif') return originalOrError(file);
  if (file.type === 'image/png' || file.type === 'image/webp') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if ((file.type === 'image/png' && isAnimatedPng(bytes)) ||
        (file.type === 'image/webp' && isAnimatedWebp(bytes))) return originalOrError(file);
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return originalOrError(file);
  }

  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return originalOrError(file);
    context.drawImage(bitmap, 0, 0, width, height);

    for (const quality of [0.85, 0.75, 0.65, 0.5]) {
      const blob = await encodeWebp(canvas, quality);
      if (blob?.type === 'image/webp' && blob.size > 0 && blob.size <= MAX_ENCODED_BYTES && blob.size < file.size) {
        const name = file.name.replace(/\.[^.]+$/, '') + '.webp';
        return { file: new File([blob], name, { type: 'image/webp' }), converted: true, width, height };
      }
    }
    return originalOrError(file);
  } finally {
    bitmap.close();
  }
}
