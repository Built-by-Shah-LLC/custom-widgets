import * as esbuild from 'esbuild';
import { chromium } from 'playwright';

const built = await esbuild.build({ entryPoints: ['src/lib/prepare-before-after-image.ts'], bundle: true,
  format: 'iife', globalName: 'ImagePrep', platform: 'browser', write: false });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><body></body>');
  await page.addScriptTag({ content: built.outputFiles[0].text });
  const result = await page.evaluate(async () => {
    const jpegCanvas = document.createElement('canvas');
    jpegCanvas.width = 3200;
    jpegCanvas.height = 1800;
    const context = jpegCanvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 3200, 1800);
    gradient.addColorStop(0, '#182b44'); gradient.addColorStop(1, '#e9a341');
    context.fillStyle = gradient; context.fillRect(0, 0, 3200, 1800);
    const source = await new Promise((resolve) => jpegCanvas.toBlob(resolve, 'image/jpeg', 0.95));
    const padded = new File([source, new Uint8Array(Math.max(0, 6 * 1024 * 1024 - source.size))], 'large.jpg', { type: 'image/jpeg' });
    const prepared = await ImagePrep.prepareBeforeAfterImage(padded);
    const bitmap = await createImageBitmap(prepared.file);
    const jpeg = { originalBytes: padded.size, resultBytes: prepared.file.size, type: prepared.file.type,
      width: bitmap.width, height: bitmap.height };
    bitmap.close();

    const orientedCanvas = document.createElement('canvas'); orientedCanvas.width = 120; orientedCanvas.height = 60;
    orientedCanvas.getContext('2d').fillRect(0, 0, 120, 60);
    const baseJpeg = new Uint8Array(await (await new Promise((resolve) => orientedCanvas.toBlob(resolve, 'image/jpeg'))).arrayBuffer());
    const exif = new Uint8Array([0xff,0xe1,0,34, 69,120,105,102,0,0, 73,73,42,0,8,0,0,0,
      1,0, 18,1,3,0,1,0,0,0,6,0,0,0, 0,0,0,0]);
    const orientedFile = new File([baseJpeg.slice(0,2), exif, baseJpeg.slice(2),
      new Uint8Array(6 * 1024 * 1024 - baseJpeg.length - exif.length)], 'oriented.jpg', { type: 'image/jpeg' });
    const orientedResult = await ImagePrep.prepareBeforeAfterImage(orientedFile);
    const orientedBitmap = await createImageBitmap(orientedResult.file);
    const oriented = { width: orientedBitmap.width, height: orientedBitmap.height, type: orientedResult.file.type };
    orientedBitmap.close();

    const pngCanvas = document.createElement('canvas');
    pngCanvas.width = 2600; pngCanvas.height = 1000;
    const pngContext = pngCanvas.getContext('2d');
    pngContext.fillStyle = 'rgba(255,0,0,1)'; pngContext.fillRect(800, 200, 1000, 600);
    const pngBlob = await new Promise((resolve) => pngCanvas.toBlob(resolve, 'image/png'));
    const png = new File([pngBlob], 'alpha.png', { type: 'image/png' });
    const preparedPng = await ImagePrep.prepareBeforeAfterImage(png);
    const alphaBitmap = await createImageBitmap(preparedPng.file);
    const sample = document.createElement('canvas'); sample.width = alphaBitmap.width; sample.height = alphaBitmap.height;
    const sampleContext = sample.getContext('2d'); sampleContext.drawImage(alphaBitmap, 0, 0);
    const alpha = sampleContext.getImageData(0, 0, 1, 1).data[3];
    alphaBitmap.close();
    return { jpeg, oriented, png: { originalBytes: png.size, resultBytes: preparedPng.file.size,
      type: preparedPng.file.type, width: sample.width, height: sample.height, cornerAlpha: alpha } };
  });
  if (result.jpeg.type !== 'image/webp' || result.jpeg.resultBytes > 4 * 1024 * 1024 ||
      Math.max(result.jpeg.width, result.jpeg.height) > 2000 || result.png.cornerAlpha !== 0 ||
      result.oriented.width !== 60 || result.oriented.height !== 120) {
    throw new Error(`Image preparation failed: ${JSON.stringify(result)}`);
  }
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
