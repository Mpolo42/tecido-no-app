import { detectScale } from './autoScale.js';
import { prepareReview } from './reviewGeometry.js';
import { polygonAreaPx } from './woundTrend.js';

// Use area moments, not the average of vertices. A reviewer may add many
// points to only one side of the outline. Winding and sampling should not
// change the center used by registration or the shape descriptor.
function moments(points) {
  let sum = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const cross = a.x * b.y - a.y * b.x;
    sum += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
    xx += (a.x ** 2 + a.x * b.x + b.x ** 2) * cross;
    yy += (a.y ** 2 + a.y * b.y + b.y ** 2) * cross;
    xy += (2 * a.x * a.y + a.x * b.y + b.x * a.y + 2 * b.x * b.y) * cross;
  }
  x /= 3 * sum;
  y /= 3 * sum;
  xx = xx / (6 * sum) - x * x;
  yy = yy / (6 * sum) - y * y;
  xy = xy / (12 * sum) - x * y;
  return { center: {x,y}, elongation: Math.hypot(xx - yy, 2 * xy) / (xx + yy) };
}

// A detected marker or a manually selected reference can only mask pixels
// and check registration consistency. Neither is used to assign a metric area.
function referenceMask(frame, review, resize) {
  const marker = detectScale(frame);
  if (review.reference === null) return marker;
  const [a,b] = review.scale.map(resize);
  const length = Math.hypot(a.x - b.x, a.y - b.y);
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const pixelsPerCm = length / review.reference;
  if (marker) {
    // Distinct or conflicting references cannot be represented by one mask.
    if (Math.hypot(center.x - marker.center.x, center.y - marker.center.y) > marker.sizePx
      || Math.abs(pixelsPerCm / marker.pixelsPerCm - 1) > 0.06) return { issue: 'disagreement' };
    return marker;
  }
  // If only the marked edge is known, cover either orientation of the paper.
  return { center, pixelsPerCm, sizePx: length * (review.reference === 2 ? 1.4 : 1) };
}

// Rasterize the confirmed polygon with horizontal scan lines. Sample the
// surrounding texture separately, excluding both the entire enclosing disk
// and any scale. Match the chromaticity and luminance units in autoContour.
function colors({data,width,height}, points, center, radius, scale) {
  const side = Math.min(width,height);
  const outer = [0,0,0,0], inner = [0,0,0,0];
  let inside = 0, outside = 0, clippedInside = 0, clippedOutside = 0;
  const far = side * 0.465;
  const near = Math.max(radius + side * 0.02,side * 0.18);
  for (let y = 0; y < height; y++) {
    const cy = y + 0.5;
    if (Math.abs(cy - center.y) > far) continue;
    const edges = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if ((a.y > cy) !== (b.y > cy)) edges.push(a.x + (cy - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    edges.sort((a,b) => a - b);
    let cursor = 0;
    for (let x = 0; x < width; x++) {
      const cx = x + 0.5;
      while (cursor < edges.length && edges[cursor] <= cx) cursor++;
      const selected = cursor % 2;
      const d2 = (cx - center.x) ** 2 + (cy - center.y) ** 2;
      if (!selected && (d2 < near ** 2 || d2 > far ** 2)) continue;
      if (scale && (cx - scale.center.x) ** 2 + (cy - scale.center.y) ** 2 < (scale.sizePx + 2) ** 2) {
        if (selected) return { issue: 'alignment' };
        continue;
      }
      const i = (y * width + x) * 4;
      if (data[i + 3] !== 255) return { issue: 'lighting' };
      const r = data[i], g = data[i+1], b = data[i+2];
      const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const clipped = light < 22 || light > 242;
      if (selected) { inside++; if (clipped) clippedInside++; }
      else { outside++; if (clipped) clippedOutside++; }
      const sum = selected ? inner : outer;
      const factor = 255 / Math.max(1,r + g + b);
      sum[0] += r * factor;
      sum[1] += g * factor;
      sum[2] += b * factor;
      sum[3] += light * 0.35;
    }
  }
  if (inside < 100 || outside < side ** 2 * 0.10) return { issue: 'alignment' };
  if (clippedInside > 0.04 * inside || clippedOutside > 0.025 * outside) return { issue: 'lighting' };
  const surround = outer.map(n => n / outside);
  return { surround, contrast: inner.slice(0,3).map((n,i) => n / inside - surround[i]) };
}

// For staff-reviewed visual series only. A review must correspond to the
// source bitmap. Never re-segment, infer a ruler, or expose review metadata.
export function reviewedFrame(frame, original, review) {
  const { width, height, data } = frame ?? {};
  const side = Math.min(width,height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || side < 160 || Math.max(width,height) > 800
    || !(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) return { issue: 'resolution' };
  let saved, points, areaPx, resize;
  try {
    saved = prepareReview(review, original).review;
    const sx = width / saved.width, sy = height / saved.height;
    if (sx > 1 || sy > 1 || Math.abs(sx - sy) > 0.5 / saved.width + 0.5 / saved.height) return { issue: 'alignment' };
    resize = p => ({ x: p.x * sx, y: p.y * sy });
    points = saved.points.map(resize);
    areaPx = polygonAreaPx(points, width, height);
  } catch { return { issue: 'alignment' }; }
  const { center, elongation } = moments(points);
  const radius = Math.max(...points.map(p => Math.hypot(p.x - center.x, p.y - center.y)));
  if (!Number.isFinite(elongation) || Math.hypot(center.x - width / 2, center.y - height / 2) > side * 0.17
    || radius > side * 0.32 || areaPx < Math.max(100, side ** 2 * 0.0025)) return { issue: 'alignment' };
  const scale = referenceMask(frame, saved, resize);
  if (scale?.issue) return scale;
  const descriptors = colors(frame, points, center, radius, scale);
  if (descriptors.issue) return descriptors;
  return { mode: 'visual', scale, points, contour: { points, areaPx, center, elongation, ...descriptors } };
}
