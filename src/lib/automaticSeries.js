import { detectScale } from './autoScale.js';
import { compareRelative, appearance } from './relativeSeries.js';
import { detectContour, detectVisualContour } from './autoContour.js';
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
  const outline = scale ? detectContour(image, scale) : detectVisualContour(image);
  if (!outline) return { issue: scale ? 'outline' : 'scale' };
  if (!scale) return { mode: 'visual', scale: null, contour: outline, points: outline.points };
  const area = outline.areaPx / (scale.pixelsPerCm ** 2);
  if (!Number.isFinite(area) || area <= 0 || area > 10000) return { issue: 'outline' };
  return { mode: 'metric', scale, contour: outline, area, points: outline.points };
}

// Independent of any manually saved measurement. Any missing input invalidates
// this window rather than silently substituting an older, more favorable photo.
export async function compareSeries(photos, measure, signal) {
  const series = latestSeries(photos);
  if (series.length < 3) return { status: 'insufficient', count: series.length };
  if (new Set(series.map(photo => photo.id)).size !== 3) return { status: 'uncertain', issue: 'duplicate' };
  const frames = [];
  const fingerprints = new Set();
  // Check the newest first so a bad new image does not trigger two more requests.
  for (const photo of series.reverse()) {
    signal?.throwIfAborted();
    const frame = await measure(photo, signal);
    signal?.throwIfAborted();
    const date = photo.captured_on;
    if (frame.issue || (frame.mode !== 'visual' && (!Number.isFinite(frame.area) || frame.area <= 0))) {
      return { status: 'uncertain', issue: frame.issue || 'outline', date };
    }
    if (frame.fingerprint && fingerprints.has(frame.fingerprint)) return { status: 'uncertain', issue: 'duplicate', date };
    if (frame.fingerprint) fingerprints.add(frame.fingerprint);
    // Do not show a confident automatic reading if the same photo has a very
    // different professional measurement. This is an engineering guard only.
    if (frame.mode !== 'visual' && photo.area_cm2 != null && Math.abs(frame.area - Number(photo.area_cm2)) > 0.25 * Number(photo.area_cm2)) {
      return { status: 'uncertain', issue: 'disagreement', date };
    }
    frames.unshift({ ...frame, date, manual: photo.area_cm2 });
  }
  if (frames.some(f => f.mode === 'visual')) return compareRelative(frames);
  const samples = frames.map(({area, date, thumbnail}) => ({ area, date, thumbnail }));
  const result = trend(samples);
  return { ...result, mode: 'metric', details: appearance(frames), samples };
}
