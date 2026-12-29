import { analyzeFrame } from './automaticSeries';
import { portalRequest } from './portal';
import { reviewedFrame } from './reviewedFrame.js';

// Temporary reduced-size images only. Never persist pixels, hashes or results
// in storage. The authenticated Edge Function checks access for each photo.
export async function measurePrivatePhoto(photo, signal, useReview = false) {
  const blob = await portalRequest({ action: 'view', photoId: photo.id }, signal);
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  try {
    signal.throwIfAborted();
    if (bitmap.width * bitmap.height > 40_000_000) return { issue: 'resolution' };
    const ratio = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
    const width = canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    const height = canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, width, height);
    const frame = ctx.getImageData(0, 0, width, height);
    const digest = await crypto.subtle.digest('SHA-256', frame.data);
    signal.throwIfAborted();
    const result = useReview ? reviewedFrame(frame, bitmap, photo.review) : analyzeFrame(frame);
    if (result.issue) return result;
    const { points } = result;
    ctx.beginPath();
    points.forEach(({x,y}, i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = Math.max(4,width / 110);
    ctx.stroke();
    ctx.strokeStyle = '#67fff0';
    ctx.lineWidth *= 0.5;
    ctx.stroke();
    return {
      ...result, width, height, data: frame.data,
      fingerprint: Array.from(new Uint8Array(digest)).join('-'),
      thumbnail: canvas.toDataURL('image/jpeg', 0.86),
    };
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
