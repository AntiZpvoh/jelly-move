import { MAX_COVER_CHARS, usableCover } from '../../../src/activity.js';

const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function prepareCoverFile(file) {
  if (!file || !TYPES.has(file.type)) {
    throw new Error('Choose a JPEG, PNG, or WebP picture.');
  }
  if (file.size > 8 * 1024 * 1024) throw new Error('This picture is too large.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture could not be read.');
  }
  try {
    let edge = 1280;
    let quality = 0.86;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const cover = paintCover(bitmap, edge, quality);
      if (usableCover(cover)) return cover;
      if (edge > 640) edge = Math.round(edge * 0.82);
      else quality = Math.max(0.7, Math.round((quality - 0.05) * 100) / 100);
    }
    throw new Error('This picture is too detailed. Try a simpler one.');
  } finally {
    bitmap.close?.();
  }
}

function paintCover(bitmap, edge, quality) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp') && webp.length <= MAX_COVER_CHARS) return webp;
  const jpeg = canvas.toDataURL('image/jpeg', quality);
  if (jpeg.length <= MAX_COVER_CHARS) return jpeg;
  return '';
}
