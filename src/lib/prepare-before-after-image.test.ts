import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareBeforeAfterImage } from './prepare-before-after-image';

afterEach(() => vi.unstubAllGlobals());

function mockCanvas(encoded: Blob | null) {
  const drawImage = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }),
    toBlob: (callback: (blob: Blob | null) => void) => callback(encoded) };
  vi.stubGlobal('document', { createElement: () => canvas });
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 3000, height: 1500, close }));
  return { canvas, drawImage, close };
}

describe('prepareBeforeAfterImage', () => {
  it('resizes a 6 MB JPEG and uploads a WebP under 4 MB', async () => {
    const { canvas, drawImage, close } = mockCanvas(new Blob([new Uint8Array(2 * 1024 * 1024)], { type: 'image/webp' }));
    const original = new File([new Uint8Array(6 * 1024 * 1024)], 'portrait.jpg', { type: 'image/jpeg' });
    const result = await prepareBeforeAfterImage(original);
    expect(result).toMatchObject({ converted: true, width: 2000, height: 1000 });
    expect(result.file.name).toBe('portrait.webp');
    expect(result.file.type).toBe('image/webp');
    expect(result.file.size).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect([canvas.width, canvas.height]).toEqual([2000, 1000]);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('preserves animated GIFs within the server limit', async () => {
    const original = new File([new Uint8Array(100)], 'moving.gif', { type: 'image/gif' });
    expect((await prepareBeforeAfterImage(original)).file).toBe(original);
  });

  it('keeps an original when WebP is unavailable or larger', async () => {
    mockCanvas(new Blob([new Uint8Array(200)], { type: 'image/png' }));
    const original = new File([new Uint8Array(100)], 'small.jpg', { type: 'image/jpeg' });
    expect((await prepareBeforeAfterImage(original)).file).toBe(original);
    vi.unstubAllGlobals();
    mockCanvas(new Blob([new Uint8Array(200)], { type: 'image/webp' }));
    expect((await prepareBeforeAfterImage(original)).file).toBe(original);
  });

  it('rejects a file that cannot fit the upload limit', async () => {
    const original = new File([new Uint8Array(6 * 1024 * 1024)], 'moving.gif', { type: 'image/gif' });
    await expect(prepareBeforeAfterImage(original)).rejects.toThrow('5 MB upload limit');
  });
});
