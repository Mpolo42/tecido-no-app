import { detectScale } from './autoScale.js';
import { detectContour } from './autoContour.js';
import { trend } from './woundTrend.js';

// The authenticated history query is ordered by date, arrival (newest first),
// then ID. Re-takes on the same day replace the prior view for automatic analysis.
export function latestSeries(photos) {
  const distinct = new Map();
  for (const photo of photos) {
    if (photo.captured_on && !distinct.has(photo.captured_on)) distinct.set(photo.captured_on, photo);
  }
  return [...distinct.values()].sort((a,b) => a.captured_on.localeCompare(b.captured_on)).slice(-3);
}

export function analyzeFrame(image) {
  if (!image || Math.min(image.width, image.height) < 160) return { issue: 'resolution' };
  const scale = detectScale(image);
  if (!scale) return { issue: 'scale' };
  const outline = detectContour(image, scale);
  if (!outline) return { issue: 'outline' };
  const area = outline.areaPx / (scale.pixelsPerCm ** 2);
  if (!Number.isFinite(area) || area <= 0 || area > 10000) return { issue: 'outline' };
  return { area, points: outline.points };
}

// Independent of any manually saved measurement. Any missing input invalidates
// this window rather than silently substituting an older, more favorable photo.
export async function compareSeries(photos, measure, signal) {
  const series = latestSeries(photos);
  if (series.length < 3) return { status: 'insufficient', count: series.length };
  if (new Set(series.map(photo => photo.id)).size !== 3) return { status: 'uncertain', issue: 'duplicate' };
  const samples = [];
  const fingerprints = new Set();
  // Check the newest first so a bad new image does not trigger two more requests.
  for (const photo of series.reverse()) {
    signal?.throwIfAborted();
    const frame = await measure(photo, signal);
    signal?.throwIfAborted();
    const date = photo.captured_on;
    if (frame.issue || !Number.isFinite(frame.area) || frame.area <= 0) {
      return { status: 'uncertain', issue: frame.issue || 'outline', date };
    }
    if (frame.fingerprint && fingerprints.has(frame.fingerprint)) return { status: 'uncertain', issue: 'duplicate', date };
    if (frame.fingerprint) fingerprints.add(frame.fingerprint);
    // Do not show a confident automatic reading if the same photo has a very
    // different professional measurement. This is an engineering guard only.
    if (photo.area_cm2 != null && Math.abs(frame.area - Number(photo.area_cm2)) > 0.25 * Number(photo.area_cm2)) {
      return { status: 'uncertain', issue: 'disagreement', date };
    }
    samples.unshift({ area: frame.area, date, thumbnail: frame.thumbnail });
  }
  const result = trend(samples);
  return { ...result, samples };
}
