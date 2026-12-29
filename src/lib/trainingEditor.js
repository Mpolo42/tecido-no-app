import { polygonAreaPx } from './woundTrend.js';

export const VERTEX_LIMIT = 256;

export function draftIssue(points, width, height) {
  if (!Array.isArray(points) || points.length < 3) return 'Marque pelo menos três pontos na borda.';
  if (points.length > VERTEX_LIMIT) return 'Use até 256 pontos por contorno.';
  try {
    polygonAreaPx(points, width, height);
  } catch (error) {
    return error.message;
  }
  return '';
}

export function clampPoint(x, y, width, height) {
  return { x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) };
}

// The bounding box already accounts for scrolling and zoom. Store original pixels.
export function localPoint(event, rect, width, height) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const x = width * (event.clientX - rect.left) / rect.width;
  const y = height * (event.clientY - rect.top) / rect.height;
  return Number.isFinite(x) && Number.isFinite(y) ? clampPoint(x, y, width, height) : null;
}

export function closestVertex(points, target, radius) {
  let index = -1;
  let distance = radius;
  points.forEach((point, i) => {
    const delta = Math.hypot(point.x - target.x, point.y - target.y);
    if (delta <= distance) {
      distance = delta;
      index = i;
    }
  });
  return index;
}

// In correction mode, add between adjacent vertices, including the closing edge.
export function insertAtEdge(points, point) {
  if (points.length < 3) return points.length;
  let distance = Infinity;
  let index = points.length;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1);
    const fraction = Math.min(1, Math.max(0, t));
    const delta = Math.hypot(point.x - a.x - fraction * dx, point.y - a.y - fraction * dy);
    if (delta < distance) {
      distance = delta;
      index = i + 1;
    }
  });
  return index;
}
