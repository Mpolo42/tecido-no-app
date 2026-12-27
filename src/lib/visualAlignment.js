// Experimental local image registration. Only surrounding texture votes for
// scale/pose. Neither lesion area nor the marker is a reference landmark.
// Cutoffs are conservative engineering choices, not clinically calibrated.
const N = 144, MID = N / 2, R = 6;
const WINDOW = (2 * R + 1) ** 2;
const validPoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const sector = (x, y) => Math.floor((Math.atan2(y - MID, x - MID) + Math.PI) * 4 / Math.PI) % 8;

function prepare(frame) {
  const { width, height, data, contour, scale } = frame ?? {};
  const center = contour?.center;
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width,height) < 160
    || Math.max(width,height) > 800 || !(data instanceof Uint8ClampedArray)
    || data.length !== width * height * 4 || !validPoint(center)
    || !Array.isArray(contour.points) || contour.points.length < 3 || contour.points.length > 10000
    || (scale != null && (!validPoint(scale.center) || !Number.isFinite(scale.sizePx) || scale.sizePx <= 0))) return null;
  const unit = Math.min(width, height) / N;
  if (Math.hypot(center.x - width / 2, center.y - height / 2) > 0.17 * N * unit) return null;
  // Mask the entire enclosing disk, plus a margin. Contour shape and size
  // matter only for deciding which pixels must never participate.
  let exclude = 0;
  for (const p of contour.points) {
    if (!validPoint(p) || p.x < 0 || p.y < 0 || p.x > width || p.y > height) return null;
    exclude = Math.max(exclude, Math.hypot(p.x - center.x, p.y - center.y));
  }
  if (!exclude) return null;
  const gray = new Float32Array(N * N).fill(NaN);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = center.x + (x - MID) * unit, py = center.y + (y - MID) * unit;
    if (Math.hypot(px - center.x, py - center.y) < exclude + 3 * unit
      || (scale && Math.hypot(px - scale.center.x, py - scale.center.y) < scale.sizePx + 3 * unit)) continue;
    const left = Math.round(px - unit / 2), right = Math.round(px + unit / 2);
    const top = Math.round(py - unit / 2), bottom = Math.round(py + unit / 2);
    if (left < 0 || top < 0 || right > width || bottom > height) continue;
    let sum = 0;
    for (let v = top; v < bottom; v++) for (let u = left; u < right; u++) {
      const i = (v * width + u) * 4;
      if (data[i + 3] !== 255) return null;
      sum += (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256;
    }
    const value = sum / ((right - left) * (bottom - top));
    if (value > 18 && value < 243) gray[y * N + x] = value;
  }
  return { gray, unit, center, offsetX: (center.x - width / 2) / unit, offsetY: (center.y - height / 2) / unit };
}

// Sparse templates are compared to all textured locations in a bounded
// search radius. Normalization cancels additive and proportional lighting.
function templates(frame, sparse) {
  const points = [];
  const step = sparse ? 3 : 1;
  for (let y = R; y < N - R; y += step) for (let x = R; x < N - R; x += step) {
    const radius = Math.hypot(x - MID,y - MID);
    if (radius > N * 0.405 || radius < N * 0.18) continue;
    let sum = 0, sum2 = 0;
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) {
      const value = frame.gray[(y + v) * N + x + u];
      sum += value;
      sum2 += value * value;
    }
    const norm = Math.sqrt(sum2 - sum * sum / WINDOW);
    if (Number.isFinite(norm) && norm > 4 * Math.sqrt(WINDOW)) {
      points.push({x,y,norm,mean:sum / WINDOW,sector:sector(x,y)});
    }
  }
  if (!sparse) return points;
  const selected = [], perSector = new Uint8Array(8);
  for (const p of points.sort((a,b) => b.norm - a.norm)) {
    if (perSector[p.sector] >= 4 || selected.some(q => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 < 10 ** 2)) continue;
    selected.push(p);
    perSector[p.sector]++;
  }
  return selected;
}

function correspondences(src, dst, patches) {
  const candidates = templates(dst,false), matches = [];
  for (const p of patches) {
    const patch = new Float32Array(WINDOW);
    let i = 0;
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) {
      patch[i++] = (src.gray[(p.y + v) * N + p.x + u] - p.mean) / p.norm;
    }
    let best = null, top = 0;
    for (const q of candidates) {
      q.score = 0;
      if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 > 24 ** 2) continue;
      let dot = 0;
      i = 0;
      for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) {
        dot += patch[i++] * dst.gray[(q.y + v) * N + q.x + u];
      }
      q.score = dot / q.norm;
      if (q.score > top) { top = q.score; best = q; }
    }
    if (top < 0.75) continue;
    const ambiguous = candidates.some(q => q.score > top - 0.045 &&
      (q.x - best.x) ** 2 + (q.y - best.y) ** 2 > 4 ** 2);
    if (!ambiguous) matches.push({p,q:best});
  }
  return matches;
}

// Least squares fit of q = (a + ib) p + (tx + ity), in grid coordinates.
function fit(matches) {
  let px = 0, py = 0, qx = 0, qy = 0;
  for (const {p,q} of matches) { px += p.x; py += p.y; qx += q.x; qy += q.y; }
  const n = matches.length;
  px /= n; py /= n; qx /= n; qy /= n;
  let dot = 0, cross = 0, norm = 0;
  for (const {p,q} of matches) {
    dot += (p.x - px) * (q.x - qx) + (p.y - py) * (q.y - qy);
    cross += (p.x - px) * (q.y - qy) - (p.y - py) * (q.x - qx);
    norm += (p.x - px) ** 2 + (p.y - py) ** 2;
  }
  if (norm < 1) return null;
  const a = dot / norm, b = cross / norm;
  const scale = Math.hypot(a,b), rotation = Math.atan2(b,a);
  const tx = qx - MID - a * (px - MID) + b * (py - MID);
  const ty = qy - MID - b * (px - MID) - a * (py - MID);
  if (scale < 0.82 || scale > 1.22 || Math.abs(rotation) > 0.22 || Math.hypot(tx,ty) > 5) return null;
  return {a,b,tx,ty,rotation,scale};
}

function error({p,q}, {a,b,tx,ty}) {
  return Math.hypot(a * (p.x - MID) - b * (p.y - MID) + tx - (q.x - MID),
    b * (p.x - MID) + a * (p.y - MID) + ty - (q.y - MID));
}

// Sector counts alone can accept features on a single side of the lesion
// when a few straddle sector boundaries. Reject an empty arc wider than 130°.
function surroundsCenter(points) {
  const angles = points.map(p => Math.atan2(p.y - MID,p.x - MID)).sort((a,b) => a-b);
  angles.push(angles[0] + Math.PI * 2);
  return angles.every((a,i) => i === 0 || a - angles[i-1] < 130 * Math.PI / 180);
}

/**
 * Returns a pixel similarity from reference to current, or null if uncertain.
 * x' = s (x cos r - y sin r) + dx, y' = s (x sin r + y cos r) + dy.
 * This describes a 2D texture match, never an absolute length or diagnosis.
 */
export function alignFrames(reference, current) {
  const src = prepare(reference), dst = prepare(current);
  if (!src || !dst || Math.hypot(src.offsetX - dst.offsetX,src.offsetY - dst.offsetY) > 0.12 * N) return null;
  const patches = templates(src,true);
  if (patches.length < 10) return null;
  const matches = correspondences(src,dst,patches);
  const minimum = Math.max(10, Math.ceil(patches.length * 0.55));
  if (matches.length < minimum) return null;
  // Deterministic exhaustive two-point consensus (at most 32 templates).
  let best = [];
  for (let i = 0; i < matches.length; i++) for (let j = 0; j < i; j++) {
    const trial = fit([matches[i],matches[j]]);
    if (!trial) continue;
    const inliers = matches.filter(m => error(m,trial) <= 1.65);
    if (inliers.length > best.length) best = inliers;
  }
  if (best.length < minimum) return null;
  const initial = fit(best);
  if (!initial) return null;
  const support = matches.filter(m => error(m,initial) <= 1.65);
  if (support.length < minimum || support.length < matches.length * 0.8
    || new Set(support.map(m => m.q)).size !== support.length
    || new Set(support.map(m => m.p.sector)).size < 6
    || !surroundsCenter(support.map(m => m.p)) || !surroundsCenter(support.map(m => m.q))) return null;
  const model = fit(support);
  if (!model || support.reduce((s,m) => s + error(m,model) ** 2,0) / support.length > 1) return null;
  const {a,b,tx,ty,rotation,scale} = model;
  const ratio = dst.unit / src.unit;
  return {
    scale:scale * ratio, rotation,
    dx:dst.center.x + tx * dst.unit - ratio * (a * src.center.x - b * src.center.y),
    dy:dst.center.y + ty * dst.unit - ratio * (b * src.center.x + a * src.center.y),
  };
}
