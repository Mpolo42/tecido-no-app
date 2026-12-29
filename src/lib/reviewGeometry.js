import { estimateArea, polygonAreaPx } from './woundTrend.js';

export function validVisit(visit) {
  return typeof visit === 'string' && (visit === '' || /^V[0-9]{4,8}$/.test(visit));
}

// A visual review must pass the same geometry checks without inventing a ruler.
export function reviewedArea({ points, scale, width, height, reference }) {
  if (!Array.isArray(points) || points.length > 256) throw new Error('Use no máximo 256 pontos para o contorno.');
  if (reference !== null) {
    if (![1, 2].includes(reference)) throw new Error('Confira a referência da foto.');
    const area = estimateArea(points, scale, width, height, reference);
    if (area > 10000 || area < 0.000005) throw new Error('O tamanho estimado está fora da faixa de registro. Confira a referência e o contorno.');
    return area;
  }
  if (!Array.isArray(scale) || scale.length) throw new Error('Reinicie a escala para revisar sem medida.');
  polygonAreaPx(points, width, height);
  return null;
}

const coordinates = ({ x, y }) => ({ x, y });

export function prepareReview({ points, scale, width, height, reference, visit, assisted }, image) {
  if (width !== image.width || height !== image.height) throw new Error('A marcação anterior não corresponde às dimensões da foto.');
  if (width * height > 40_000_000) throw new Error('A imagem excede a resolução permitida.');
  if (!validVisit(visit)) throw new Error('Use V e de 4 a 8 dígitos ou deixe o código em branco.');
  if (typeof assisted !== 'boolean') throw new Error('Confira a origem da marcação.');
  const area = reviewedArea({ points, scale, width, height, reference });
  // The SVG polygon and the database both close the last edge implicitly.
  const polygon = points.map(coordinates);
  if (Math.hypot(polygon[0].x - polygon.at(-1).x, polygon[0].y - polygon.at(-1).y) <= 1e-6) polygon.pop();
  return {
    area,
    review: { points: polygon, scale: scale.map(coordinates), width, height, reference, visit, assisted },
  };
}

export function suggestAt(image, seed, propose) {
  const width = image.naturalWidth, height = image.naturalHeight;
  const ratio = Math.min(1, 800 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const sx = canvas.width / width, sy = canvas.height / height;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = propose(frame, seed ? { x: seed.x * sx, y: seed.y * sy } : null);
    if (result?.issue || !Array.isArray(result?.points) || result.points.length > 256) {
      throw new Error('Não foi possível sugerir uma borda. Indique outro centro ou marque o contorno manualmente.');
    }
    polygonAreaPx(result.points, canvas.width, canvas.height);
    return result.points.map(({ x, y }) => ({ x: Math.min(x / sx, width), y: Math.min(y / sy, height) }));
  } finally {
    canvas.width = canvas.height = 0;
  }
}
