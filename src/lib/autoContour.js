/**
 * Segmentação experimental de uma única região cromática central. O modelo
 * é ajustado a cada foto, sem rótulos de pacientes ou chamadas de rede.
 * Uma região de cor diferente pode ser pele, sombra ou outro objeto. Estas
 * verificações geométricas e de contraste não identificam tecido ou doença.
 * Os limites são técnicos e não foram validados como critérios clínicos.
 */
const MAX_GRID = 360;

// Learn a pair of centroids in RGB chromaticity and downweighted brightness.
// The outer annulus estimates the reference class. A separate central seed
// lets images with different palettes exchange the lighter and darker classes.
function distance(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
    + (a[2] - b[2]) ** 2 + (a[3] - b[3]) ** 2;
}

function mean(samples) {
  const sum = [0, 0, 0, 0];
  for (const p of samples) for (let k = 0; k < 4; k++) sum[k] += p[k];
  return sum.map(x => x / samples.length);
}

function cluster(samples, ring, core) {
  if (ring.length < 100 || core.length < 50) return null;
  let outer = mean(ring);
  const contrast = core.filter(p => distance(p, outer) > 22 ** 2);
  if (contrast.length < 25) return null;
  let inner = mean(contrast);
  for (let i = 0; i < 12; i++) {
    const foreground = [], background = [];
    for (const p of samples) {
      (distance(p, inner) < distance(p, outer) ? foreground : background).push(p);
    }
    if (foreground.length < 45 || background.length < samples.length * 0.58) return null;
    const next = mean(foreground), base = mean(background);
    const delta = distance(inner, next) + distance(outer, base);
    inner = next;
    outer = base;
    if (delta < 0.001) break;
  }
  const gap = distance(inner, outer);
  // Pure brightness differences easily arise from shadows.
  if (gap < 24 ** 2 || gap - (inner[3] - outer[3]) ** 2 < 15 ** 2) return null;
  for (const p of samples) p.score = (distance(p, outer) - distance(p, inner)) / gap;
  if (ring.filter(p => p.score > -0.3).length > ring.length * 0.04) return null;
  return { gap, inner, outer };
}

function segment(grid, samples, stride) {
  // Local majority filters isolated sensor noise before component labelling.
  const mask = new Uint8Array(grid.length);
  const around = [-stride - 1, -stride, -stride + 1, -1, 0, 1, stride - 1, stride, stride + 1];
  for (const p of samples) {
    let votes = 0;
    for (const offset of around) if (grid[p.i + offset]?.score > 0) votes++;
    if (votes >= 5) mask[p.i] = 1;
  }
  const neighbors = [1, stride, -1, -stride];
  let best = [], rest = 0;
  for (const p of samples) {
    if (mask[p.i] !== 1) continue;
    const group = [p.i];
    mask[p.i] = 2;
    for (let n = 0; n < group.length; n++) {
      for (const offset of neighbors) {
        const i = group[n] + offset;
        if (mask[i] !== 1) continue;
        mask[i] = 2;
        group.push(i);
      }
    }
    if (group.length > best.length) { rest += best.length; best = group; }
    else rest += group.length;
  }
  if (best.length < Math.max(100, samples.length * 0.004) || best.length > samples.length * 0.32
    || rest > Math.max(12, best.length * 0.04)) return null;
  return best;
}

// Follow oriented pixel edges instead of fitting an ellipse or a convex hull.
// A second loop (hole), self-contact or clipping against a mask is ambiguous.
function trace(grid, cells, stride, step, gap) {
  const edges = new Map();
  const sides = [-stride, 1, stride, -1];
  const corners = [0, 1, stride + 1, stride, 0];
  let x = 0, y = 0, sharp = 0, unsure = 0, clipped = 0;
  for (const i of cells) grid[i].selected = true;
  for (const i of cells) {
    const p = grid[i];
    x += i % stride + 0.5;
    y += Math.floor(i / stride) + 0.5;
    if (p.score < 0.35) unsure++;
    if (p[3] < 22 * 0.35 || p[3] > 242 * 0.35) clipped++;
    for (let k = 0; k < 4; k++) {
      const other = grid[i + sides[k]];
      if (!other) return null;
      if (other.selected) continue;
      const start = i + corners[k];
      if (edges.has(start)) return null;
      edges.set(start, i + corners[k + 1]);
      if (distance(p, other) > gap * 0.085) sharp++;
    }
  }
  const length = edges.size;
  if (clipped > cells.length * 0.04 || length > 9 * Math.sqrt(cells.length) || sharp < length * 0.48
    || unsure > cells.length * 0.14) return null;
  const first = edges.keys().next().value;
  let cursor = first;
  const points = [];
  do {
    if (!edges.has(cursor)) return null;
    points.push({ x: cursor % stride * step, y: Math.floor(cursor / stride) * step });
    const next = edges.get(cursor);
    edges.delete(cursor);
    cursor = next;
  } while (cursor !== first);
  if (edges.size || points.length < 4) return null;
  const center = { x: x / cells.length * step, y: y / cells.length * step };
  // Principal-axis elongation from area moments, independent of roll and zoom.
  let xx = 0, xy = 0, yy = 0;
  for (const i of cells) {
    const dx = i % stride + 0.5 - x / cells.length;
    const dy = Math.floor(i / stride) + 0.5 - y / cells.length;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const elongation = Math.hypot(xx - yy, 2 * xy) / (xx + yy);
  return { areaPx: cells.length * step ** 2, points, center, elongation };
}

/**
 * Input is an opaque RGBA frame and the detected 20 mm square marker.
 * Coordinates and area are returned in input pixels, never in grid units.
 * Any unsupported input or ambiguous segmentation returns null.
 */
export function detectContour(image, scale) {
  if (!scale) return null;
  return segmentFrame(image, scale);
}

// Explicit entry point for a relative comparison. No invented pixels/cm.
export function detectVisualContour(image) {
  return segmentFrame(image, null);
}

function segmentFrame(image, scale) {
  const { data, width, height } = image ?? {};
  const { center, sizePx, pixelsPerCm } = scale ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  const side = Math.min(width, height);
  if (side < 160 || Math.max(width, height) > 800
    || !(data instanceof Uint8ClampedArray) || data.length !== width * height * 4) return null;
  if (scale && (!Number.isFinite(center?.x) || !Number.isFinite(center?.y) || !Number.isFinite(sizePx)
    || !Number.isFinite(pixelsPerCm) || pixelsPerCm <= 0 || sizePx < 12 || sizePx > side * 0.45
    || Math.abs(sizePx - 2 * pixelsPerCm) > sizePx * 0.12
    || center.x < sizePx / 2 || center.y < sizePx / 2
    || center.x > width - sizePx / 2 || center.y > height - sizePx / 2)) return null;
  const step = Math.ceil(Math.max(width, height) / MAX_GRID);
  const stride = Math.floor(width / step), rows = Math.floor(height / step);
  const grid = new Array(stride * rows), samples = [], ring = [], core = [];
  let clipped = 0;
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < stride - 1; x++) {
      const cx = (x + 0.5) * step, cy = (y + 0.5) * step;
      const radius2 = ((cx - width / 2) ** 2 + (cy - height / 2) ** 2) / side ** 2;
      // Exclude the complete 28 mm paper, including the rotated white corners.
      if (radius2 > 0.465 ** 2 || (scale && (cx - center.x) ** 2 + (cy - center.y) ** 2 < (sizePx + step) ** 2)) continue;
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < step; dy++) {
        let j = ((y * step + dy) * width + x * step) * 4;
        for (let dx = 0; dx < step; dx++, j += 4) {
          if (data[j + 3] !== 255) return null;
          r += data[j]; g += data[j + 1]; b += data[j + 2];
        }
      }
      const total = r + g + b;
      const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / step ** 2;
      if (light < 22 || light > 242) clipped++;
      const factor = 255 / Math.max(1, total);
      const p = [r * factor, g * factor, b * factor, light * 0.35];
      p.i = y * stride + x;
      grid[p.i] = p;
      samples.push(p);
      if (radius2 > 0.37 ** 2) ring.push(p);
      if (radius2 < 0.20 ** 2) core.push(p);
    }
  }
  if (!samples.length || clipped > samples.length * 0.025) return null;
  const model = cluster(samples, ring, core);
  if (!model) return null;
  const cells = segment(grid, samples, stride);
  if (!cells) return null;
  const result = trace(grid, cells, stride, step, model.gap);
  if (!result || Math.hypot(result.center.x - width / 2, result.center.y - height / 2) > side * 0.17) return null;
  const contrast = model.inner.slice(0,3).map((v,i) => v - model.outer[i]);
  return { ...result, contrast, surround: model.outer };
}
