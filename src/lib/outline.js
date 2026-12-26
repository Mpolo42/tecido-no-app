/**
 * Sugestão síncrona e experimental de contorno a partir de uma imagem já carregada.
 * O traçado manual fornece pseudo-rótulos: interior afastado da borda e anel
 * exterior. Ajusta-se um discriminante linear de cor RGB com médias aparadas e
 * variância diagonal regularizada. Amostras espaciais reservadas verificam a
 * separação local antes de qualquer ajuste. Isso é aprendizado supervisionado
 * pelos exemplos da marcação, não uma validação da borda real ou de diagnóstico.
 *
 * Cada vértice só pode se deslocar ao longo de sua normal local, até o menor de
 * 6 pixels da imagem reduzida, 4% da raiz da área e 2,5% da menor dimensão.
 * A maioria (80%) precisa mostrar contraste interno/externo consistente; os
 * demais ficam na posição manual. Rejeitam-se geometria insegura, pouca cor
 * separável e alteração de área acima de 30%. Os limites são de engenharia e
 * não foram calibrados para uso clínico. A saída é uma nova lista, com o mesmo
 * número e ordem de pontos em pixels ORIGINAIS, e requer revisão profissional.
 *
 * Não identifica tecido, infecção, necrose ou evolução, não usa APIs externas,
 * não salva nem envia a foto e não substitui a anotação manual. Curvatura,
 * iluminação, sombras e o próprio traçado podem induzir uma sugestão errada.
 * Não use o sucesso do ajuste como certeza de medição ou de adequação clínica.
 */

const MAX_SIDE = 320;
const MAX_VERTICES = 256;

function distanceSquared(a, b) { return (a.x - b.x) ** 2 + (a.y - b.y) ** 2; }
function signedArea(points) {
  const base = points[0];
  return points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + (a.x - base.x) * (b.y - base.y) - (b.x - base.x) * (a.y - base.y);
  }, 0) / 2;
}

function turn(a, b, c) {
  const left = (b.x - a.x) * (c.y - a.y);
  const right = (b.y - a.y) * (c.x - a.x);
  const value = left - right;
  return Math.abs(value) <= 64 * Number.EPSILON * Math.max(1, Math.abs(left) + Math.abs(right)) ? 0 : Math.sign(value);
}

function onSegment(a, b, p) {
  return turn(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) - 1e-6 && p.x <= Math.max(a.x, b.x) + 1e-6
    && p.y >= Math.min(a.y, b.y) - 1e-6 && p.y <= Math.max(a.y, b.y) + 1e-6;
}

function crossing(a, b, c, d) {
  const abC = turn(a, b, c); const abD = turn(a, b, d);
  const cdA = turn(c, d, a); const cdB = turn(c, d, b);
  return (abC * abD < 0 && cdA * cdB < 0) || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

function safePolygon(points, width, height) {
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_VERTICES) {
    throw new Error('Use um contorno com 3 a 256 vértices para a sugestão local.');
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i]; const b = points[(i + 1) % points.length];
    if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y) || a.x < 0 || a.y < 0 || a.x > width || a.y > height) {
      throw new Error('O contorno precisa ter coordenadas numéricas dentro da imagem original.');
    }
    for (let j = 0; j < i; j++) if (distanceSquared(a, points[j]) <= 1e-12) throw new Error('O contorno contém pontos repetidos. Refaça a marcação manual.');
    if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) throw new Error('Há um vértice inválido no contorno.');
    const previous = points[(i + points.length - 1) % points.length];
    if (previous && turn(previous, a, b) === 0
      && (previous.x - a.x) * (b.x - a.x) + (previous.y - a.y) * (b.y - a.y) > 0) {
      throw new Error('O contorno volta sobre uma borda. Refaça a marcação manual.');
    }
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      const c = points[j]; const d = points[(j + 1) % points.length];
      if (c && d && crossing(a, b, c, d)) throw new Error('O contorno se cruza ou toca outra borda. Refaça a marcação manual.');
    }
  }
  const area = signedArea(points);
  if (!Number.isFinite(area) || Math.abs(area) < 4) throw new Error('O contorno tem área nula ou insuficiente para uma sugestão segura.');
  return area;
}

function imagePixels(image, width, height) {
  try {
    const canvas = typeof globalThis.OffscreenCanvas === 'function'
      ? new globalThis.OffscreenCanvas(width, height)
      : globalThis.document?.createElement('canvas');
    if (!canvas) throw new Error('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('context');
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    if (pixels.length !== width * height * 4) throw new Error('pixels');
    return pixels;
  } catch {
    throw new Error('Não foi possível ler a foto local. Aguarde seu carregamento e use uma imagem acessível ao navegador.');
  }
}

function location(x, y, polygon) {
  let inside = false; let nearest = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]; const b = polygon[(i + 1) % polygon.length];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x; const dy = b.y - a.y;
    const fraction = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, (x - a.x - fraction * dx) ** 2 + (y - a.y - fraction * dy) ** 2);
  }
  return { inside, distance: Math.sqrt(nearest) };
}

function fitClass(samples) {
  const mean = []; const variance = [];
  for (let channel = 0; channel < 3; channel++) {
    const sorted = samples.map((sample) => sample[channel]).sort((a, b) => a - b);
    const trim = Math.floor(sorted.length * 0.1);
    const retained = sorted.slice(trim, sorted.length - trim);
    const average = retained.reduce((sum, value) => sum + value, 0) / retained.length;
    mean.push(average);
    variance.push(retained.reduce((sum, value) => sum + (value - average) ** 2, 0) / retained.length);
  }
  return { mean, variance };
}

function train(pixels, width, height, polygon, margin, ring) {
  const trainSets = [[], []]; const holdout = [[], []];
  const minX = Math.max(0, Math.floor(Math.min(...polygon.map((p) => p.x)) - ring));
  const minY = Math.max(0, Math.floor(Math.min(...polygon.map((p) => p.y)) - ring));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...polygon.map((p) => p.x)) + ring));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...polygon.map((p) => p.y)) + ring));
  for (let y = minY; y <= maxY; y += 2) for (let x = minX; x <= maxX; x += 2) {
    const { inside, distance } = location(x + 0.5, y + 0.5, polygon);
    if (distance < margin || (!inside && distance > ring)) continue;
    const index = 4 * (y * width + x);
    if (pixels[index + 3] < 250) continue;
    const sample = [pixels[index] / 255, pixels[index + 1] / 255, pixels[index + 2] / 255];
    const label = inside ? 1 : 0;
    const target = ((x * 31 + y * 17) % 5 === 0) ? holdout : trainSets;
    target[label].push(sample);
  }
  if (trainSets.some((set) => set.length < 30) || holdout.some((set) => set.length < 8)) {
    throw new Error('Há poucos exemplos internos e externos. Amplie a foto ou revise o traçado; mantenha a marcação manual.');
  }
  const background = fitClass(trainSets[0]); const foreground = fitClass(trainSets[1]);
  const weights = []; const middle = []; let separation = 0;
  for (let channel = 0; channel < 3; channel++) {
    const variance = (background.variance[channel] + foreground.variance[channel]) / 2 + 0.0064;
    const difference = foreground.mean[channel] - background.mean[channel];
    weights.push(difference / variance);
    middle.push((foreground.mean[channel] + background.mean[channel]) / 2);
    separation += difference * difference / variance;
  }
  const score = (rgb) => weights.reduce((sum, weight, channel) => sum + weight * (rgb[channel] - middle[channel]), 0);
  const balancedAccuracy = holdout.reduce((sum, samples, label) => sum + samples.filter((sample) => (score(sample) > 0 ? 1 : 0) === label).length / samples.length, 0) / 2;
  if (separation < 4 || balancedAccuracy < 0.82) {
    throw new Error('As cores internas e externas não têm separação suficiente para sugerir a borda. Mantenha o contorno manual.');
  }
  return { score, separation };
}

function interpolate(pixels, width, height, x, y) {
  const px = Math.max(0, Math.min(width - 1, x - 0.5));
  const py = Math.max(0, Math.min(height - 1, y - 0.5));
  const x0 = Math.floor(px); const y0 = Math.floor(py);
  const x1 = Math.min(x0 + 1, width - 1); const y1 = Math.min(y0 + 1, height - 1);
  const result = [0, 0, 0];
  const corners = [[x0, y0, (1 - px + x0) * (1 - py + y0)], [x1, y0, (px - x0) * (1 - py + y0)], [x0, y1, (1 - px + x0) * (py - y0)], [x1, y1, (px - x0) * (py - y0)]];
  for (const [cx, cy, weight] of corners) {
    const index = 4 * (cy * width + cx);
    if (pixels[index + 3] < 250 && weight > 0) return null;
    for (let channel = 0; channel < 3; channel++) result[channel] += weight * pixels[index + channel] / 255;
  }
  return result;
}

function boundaryEvidence(candidate, normal, pixels, width, height, model) {
  const values = [];
  for (const tangent of [-1, 0, 1]) {
    const cx = candidate.x - normal.y * tangent; const cy = candidate.y + normal.x * tangent;
    const inside = interpolate(pixels, width, height, cx - normal.x * 1.5, cy - normal.y * 1.5);
    const outside = interpolate(pixels, width, height, cx + normal.x * 1.5, cy + normal.y * 1.5);
    const centre = interpolate(pixels, width, height, cx, cy);
    if (!inside || !outside || !centre) return null;
    values.push([model.score(inside), model.score(outside), model.score(centre)]);
  }
  const average = (index) => values.reduce((sum, value) => sum + value[index], 0) / values.length;
  const inner = average(0); const outer = average(1); const centre = average(2);
  if (inner < model.separation * 0.10 || outer > -model.separation * 0.10) return null;
  return (inner - outer - 0.7 * Math.abs(centre)) / model.separation;
}

/** @returns {Array<{x:number,y:number}>} Síncrono; Error em português na abstenção. */
export function suggestOutline(image, points) {
  const width = image?.naturalWidth; const height = image?.naturalHeight;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 32 || height < 32
    || width > 1_000_000 || height > 1_000_000 || image.complete === false) {
    throw new Error('Aguarde uma imagem carregada com dimensões suficientes para analisar o contorno.');
  }
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_VERTICES + 1) throw new Error('Marque primeiro um contorno aproximado com 3 a 256 vértices.');
  const copied = points.map((p) => ({ x: p?.x, y: p?.y }));
  const closed = distanceSquared(copied[0], copied.at(-1)) <= 1e-12;
  if (closed) copied.pop();
  safePolygon(copied, width, height);
  const factor = Math.min(1, MAX_SIDE / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * factor)); const targetHeight = Math.max(1, Math.round(height * factor));
  // Rounding may create slightly different horizontal and vertical scale ratios.
  const ratioX = targetWidth / width; const ratioY = targetHeight / height;
  const polygon = copied.map((p) => ({ x: p.x * ratioX, y: p.y * ratioY }));
  const originalArea = safePolygon(polygon, targetWidth, targetHeight);
  const movement = Math.min(6, 0.04 * Math.sqrt(Math.abs(originalArea)), 0.025 * Math.min(targetWidth, targetHeight));
  if (Math.abs(originalArea) < 400 || movement < 0.75) throw new Error('O contorno está pequeno demais para aprender uma borda com segurança. Use a marcação manual.');
  const margin = Math.max(2, movement * 1.5); const ring = Math.max(6, movement * 4);
  if (polygon.some((p) => p.x < margin + movement || p.y < margin + movement || p.x > targetWidth - margin - movement || p.y > targetHeight - margin - movement)) {
    throw new Error('O contorno está perto do limite da foto. É necessário enxergar também a região externa para sugerir a borda.');
  }
  const pixels = imagePixels(image, targetWidth, targetHeight);
  const model = train(pixels, targetWidth, targetHeight, polygon, margin, ring);
  const clockwise = originalArea > 0 ? 1 : -1;
  let supported = 0;
  const suggested = polygon.map((current, i) => {
    const previous = polygon[(i + polygon.length - 1) % polygon.length]; const next = polygon[(i + 1) % polygon.length];
    const length1 = Math.hypot(current.x - previous.x, current.y - previous.y); const length2 = Math.hypot(next.x - current.x, next.y - current.y);
    const nx = clockwise * ((current.y - previous.y) / length1 + (next.y - current.y) / length2);
    const ny = -clockwise * ((current.x - previous.x) / length1 + (next.x - current.x) / length2);
    const length = Math.hypot(nx, ny);
    if (length < 1e-8) return { ...current };
    const normal = { x: nx / length, y: ny / length };
    let best = null;
    const steps = Math.max(4, Math.ceil(movement * 4));
    for (let step = -steps; step <= steps; step++) {
      const offset = movement * step / steps;
      const candidate = { x: current.x + normal.x * offset, y: current.y + normal.y * offset };
      const evidence = boundaryEvidence(candidate, normal, pixels, targetWidth, targetHeight, model);
      if (evidence === null) continue;
      const objective = evidence - 0.03 * (offset / movement) ** 2;
      if (!best || objective > best.objective + 1e-12 || (Math.abs(objective - best.objective) <= 1e-12 && Math.abs(offset) < best.offset)) best = { candidate, objective, offset: Math.abs(offset) };
    }
    if (!best) return { ...current };
    supported++;
    return best.candidate;
  });
  if (supported < Math.ceil(polygon.length * 0.80)) throw new Error('A borda não apresenta contraste consistente em pontos suficientes. Mantenha o contorno manual.');
  const proposedArea = safePolygon(suggested, targetWidth, targetHeight);
  if (Math.sign(proposedArea) !== Math.sign(originalArea) || Math.abs(proposedArea / originalArea - 1) > 0.30) {
    throw new Error('O ajuste mudaria demais o contorno. Revise a marcação manual sem aplicar a sugestão.');
  }
  const result = suggested.map((p) => ({ x: p.x / ratioX, y: p.y / ratioY }));
  safePolygon(result, width, height);
  if (closed) result.push({ ...result[0] });
  return result;
}
