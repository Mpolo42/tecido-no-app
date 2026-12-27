import { trend } from './woundTrend.js';
import { alignFrames } from './visualAlignment.js';

const inconclusive = issue => ({ mode: 'visual', status: 'uncertain', issue });
const spread = values => Math.max(...values) - Math.min(...values);
const valid = t => t && [t.scale, t.rotation, t.dx, t.dy].every(Number.isFinite) && t.scale > 0;

function mapPoint(transform, x, y) {
  const c = transform.scale * Math.cos(transform.rotation);
  const s = transform.scale * Math.sin(transform.rotation);
  return {x: x * c - y * s + transform.dx, y: x * s + y * c + transform.dy};
}

// Independent registrations must lead to the same third image, whether
// reached directly or through the second date. No lesion size participates.
function consistent([a, b, c], ab, ac, bc) {
  if (![ab, ac, bc].every(valid)) return false;
  if (Math.abs(ab.scale * bc.scale / ac.scale - 1) > 0.04) return false;
  if (Math.cos(ab.rotation + bc.rotation - ac.rotation) < Math.cos(0.05)) return false;
  const p = mapPoint(ab, a.width / 2, a.height / 2);
  const via = mapPoint(bc, p.x, p.y);
  const direct = mapPoint(ac, a.width / 2, a.height / 2);
  if (Math.hypot(via.x - direct.x, via.y - direct.y) > Math.min(c.width, c.height) * 0.025) return false;
  // A mixed series may have two physical markers. Use them only to reject
  // contradictory registrations, never to infer a missing physical area.
  return [[a,b,ab],[a,c,ac],[b,c,bc]].every(([from,to,t]) =>
    !from.scale || !to.scale || Math.abs(t.scale * from.scale.pixelsPerCm / to.scale.pixelsPerCm - 1) <= 0.06);
}

export function appearance(frames) {
  const regions = frames.map(f => f.contour);
  const surroundings = regions.map(region => region?.surround);
  if (!surroundings.every(s => s?.length === 4 && s.every(Number.isFinite))) return {};
  // Only compare chromaticity relative to the surrounding region if that
  // reference itself is similar. Neither descriptor labels tissue or disease.
  const lighting = spread(surroundings.map(s => s[3])) / 0.35;
  const colorShift = Math.hypot(...[0,1,2].map(i => spread(surroundings.map(s => s[i]))));
  if (lighting > 40 || colorShift > 17) return { inconsistent: true };
  const shape = spread(regions.map(region => region.elongation));
  const contrast = Math.hypot(...[0,1,2].map(i => spread(regions.map(region => region.contrast[i]))));
  return { shapeChanged: shape > 0.18, colorChanged: contrast > 16 };
}

// All limits are engineering safeguards for an experimental visualization.
// The result deliberately omits physical units, percentage and clinical grades.
export function compareRelative(frames, align = alignFrames) {
  if (frames.length !== 3 || frames.some(f => !f?.data || !(f.contour?.areaPx > 0))) return inconclusive('alignment');
  const details = appearance(frames);
  if (details.inconsistent) return inconclusive('lighting');
  const [a,b,c] = frames;
  const ab = align(a,b);
  if (!valid(ab)) return inconclusive('alignment');
  const ac = align(a,c);
  if (!valid(ac)) return inconclusive('alignment');
  const bc = align(b,c);
  if (!consistent(frames, ab, ac, bc)) return inconclusive('alignment');
  const relative = frames.map((frame,i) => frame.contour.areaPx / a.contour.areaPx / ([1,ab.scale,ac.scale][i] ** 2));
  if (relative.some(value => !Number.isFinite(value) || value < 0.10 || value > 10)) return inconclusive('alignment');
  const {status} = trend(frames.map((frame, i) => ({date:frame.date, area:relative[i]})));
  // Suppress marginal changes that could be explained by residual zoom error.
  const range = relative[2] - 1;
  const marginal = (status === 'increasing' || status === 'decreasing') && Math.abs(range) < 0.20;
  const manual = frames.map((frame, i) => ({manual:frame.manual, value:relative[i]}))
    .filter(row => row.manual != null);
  if (manual.length >= 2) {
    const first = manual[0], last = manual.at(-1);
    if (Math.abs((last.value / first.value) / (last.manual / first.manual) - 1) > 0.25) return inconclusive('disagreement');
  }
  const final = marginal ? 'uncertain' : status;
  return {
    mode: 'visual', status: final, details,
    samples: frames.map((frame,i) => ({ date: frame.date, thumbnail: frame.thumbnail,
      relative: final === 'uncertain' ? null : relative[i] })),
  };
}
