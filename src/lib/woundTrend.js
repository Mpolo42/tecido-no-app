/**
 * Planimetria 2D e regressão experimental local da área APARENTE de uma lesão.
 * Nenhuma função lê imagens, usa rede, armazena dados ou reconhece o contorno.
 * O chamador deve garantir que as fotos sejam da mesma lesão, com referência
 * real de 1 ou 2 cm junto à lesão e no mesmo plano, câmera aproximadamente normal à
 * superfície e técnica comparável entre datas. Uma referência linear não corrige
 * perspectiva, curvatura, profundidade, recortes ou erro de anotação.
 *
 * estimateArea usa a fórmula do polígono (shoelace), convertendo pixels² pelo
 * quadrado da distância em pixels dos dois pontos dividida pelo comprimento real em centímetros.
 * Coordenadas são da imagem original, com bordas 0..width e 0..height inclusivas.
 * Aceita fechamento explícito (último ponto igual ao primeiro), sem modificar
 * a entrada. Limites técnicos: até 1.000 vértices e dimensões até 1.000.000 px;
 * referência de pelo menos 10 px e área de pelo menos 4 px² para evitar medidas
 * numericamente resolvidas, mas extremamente sensíveis à marcação de um pixel.
 * Esses limites não certificam a precisão da fotografia.
 *
 * trend ajusta um modelo estatístico real, Theil–Sen: mediana das inclinações
 * entre pares de datas, com intercepto mediano. Datas iguais contribuem uma vez,
 * pela mediana das áreas daquele dia. Valores ausentes não são preenchidos.
 * A faixa leave-one-date-out mede sensibilidade à retirada de uma data; NÃO é
 * intervalo de confiança, probabilidade clínica ou previsão de cicatrização.
 *
 * A classificação é descritiva e usa regras de engenharia não validadas
 * clinicamente: banda de ±10% da área de referência ao longo do período,
 * máximo resíduo relativo de 25% e divergência intradia de 25%. A referência é
 * a área da primeira data, se positiva; caso contrário, a mediana das áreas
 * (piso numérico 1e-6).
 * Só se informa direção quando todos os ajustes leave-one-out ultrapassam a
 * banda nessa direção; "stable" exige todos dentro da banda e pouco ruído.
 * Falta de dados, valores conflitantes ou instabilidade causam abstenção.
 * Nem "decreasing" nem "stable" significam melhora, segurança ou cura. Não se
 * inferem infecção, perfusão, profundidade, gravidade, diagnóstico ou tratamento.
 * São necessárias avaliação clínica e validação independente antes de uso clínico.
 *
 * Referências metodológicas e limitações:
 * https://itl.nist.gov/div898/software/dataplot/refman1/auxillar/ts_fit.htm
 * https://pmc.ncbi.nlm.nih.gov/articles/PMC8875057/
 * https://www.nice.org.uk/guidance/ng19/chapter/Recommendations#diabetic-foot-ulcer
 */

const MAX_POINTS = 1000;
const MAX_DIMENSION = 1_000_000;
const MAX_ROWS = 500;
const MAX_DATES = 120;
const MAX_AREA = 1e12;
const POINT_EPSILON = 1e-6;
const CHANGE_BAND_RATIO = 0.10;
const MAX_NOISE_RATIO = 0.25;
const DAY_MS = 86_400_000;

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function samePoint(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= POINT_EPSILON;
}

function validatePoint(point, width, height) {
  if (!point || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)
    || point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
    throw new Error('Marque os pontos dentro da imagem original, com coordenadas numéricas válidas.');
  }
  return { x: point.x, y: point.y };
}

function orientation(a, b, c) {
  const left = (b.x - a.x) * (c.y - a.y);
  const right = (b.y - a.y) * (c.x - a.x);
  const cross = left - right;
  const epsilon = 64 * Number.EPSILON * Math.max(1, Math.abs(left) + Math.abs(right));
  return Math.abs(cross) <= epsilon ? 0 : Math.sign(cross);
}

function onSegment(a, b, point) {
  return orientation(a, b, point) === 0
    && point.x >= Math.min(a.x, b.x) - POINT_EPSILON
    && point.x <= Math.max(a.x, b.x) + POINT_EPSILON
    && point.y >= Math.min(a.y, b.y) - POINT_EPSILON
    && point.y <= Math.max(a.y, b.y) + POINT_EPSILON;
}

function intersects(a, b, c, d) {
  const abc = orientation(a, b, c);
  const abd = orientation(a, b, d);
  const cda = orientation(c, d, a);
  const cdb = orientation(c, d, b);
  return (abc * abd < 0 && cda * cdb < 0)
    || (abc === 0 && onSegment(a, b, c))
    || (abd === 0 && onSegment(a, b, d))
    || (cda === 0 && onSegment(c, d, a))
    || (cdb === 0 && onSegment(c, d, b));
}

/** Valida a topologia e retorna apenas pixels², sem presumir uma escala física. */
export function polygonAreaPx(points, width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new Error('Informe dimensões inteiras válidas da imagem original.');
  }
  if (!Array.isArray(points) || points.length < 3 || points.length > MAX_POINTS + 1) {
    throw new Error('Marque um contorno com 3 a 1.000 pontos.');
  }
  const polygon = points.map((point) => validatePoint(point, width, height));
  if (samePoint(polygon[0], polygon.at(-1))) polygon.pop();
  if (polygon.length < 3 || polygon.length > MAX_POINTS) {
    throw new Error('O contorno precisa ter pelo menos três vértices distintos e até 1.000 pontos.');
  }
  for (let i = 0; i < polygon.length; i++) {
    const previous = polygon[(i + polygon.length - 1) % polygon.length];
    const current = polygon[i];
    const next = polygon[(i + 1) % polygon.length];
    for (let j = i + 1; j < polygon.length; j++) {
      if (samePoint(current, polygon[j])) throw new Error('O contorno contém pontos repetidos. Marque a borda sem voltar sobre ela.');
    }
    if (orientation(previous, current, next) === 0
      && (previous.x - current.x) * (next.x - current.x) + (previous.y - current.y) * (next.y - current.y) > 0) {
      throw new Error('O contorno volta sobre uma borda já marcada. Refaça a marcação.');
    }
    for (let j = i + 1; j < polygon.length; j++) {
      if (j === i + 1 || (i === 0 && j === polygon.length - 1)) continue;
      if (intersects(current, next, polygon[j], polygon[(j + 1) % polygon.length])) {
        throw new Error('O contorno cruza ou toca outra parte da própria borda. Refaça a marcação.');
      }
    }
  }
  // Translation reduces cancellation for a small contour far from the origin.
  const origin = polygon[0];
  let doubleArea = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    doubleArea += (a.x - origin.x) * (b.y - origin.y) - (b.x - origin.x) * (a.y - origin.y);
  }
  const pixelArea = Math.abs(doubleArea) / 2;
  if (pixelArea < 4) throw new Error('O contorno tem área nula ou pequena demais em pixels. Refaça a marcação em uma imagem mais nítida.');
  return pixelArea;
}

/** @returns {number} Área aparente em cm²; lança Error em português se inválida. */
export function estimateArea(points, scale, width, height, referenceCm = 1) {
  if (![1, 2].includes(referenceCm)) throw new Error('Escolha uma referência de 1 ou 2 cm.');
  const pixelArea = polygonAreaPx(points, width, height);
  if (!Array.isArray(scale) || scale.length !== 2) {
    throw new Error('Marque exatamente dois pontos correspondentes à referência selecionada.');
  }
  const ruler = scale.map((point) => validatePoint(point, width, height));
  const pixelsPerCm = Math.hypot(ruler[1].x - ruler[0].x, ruler[1].y - ruler[0].y) / referenceCm;
  if (pixelsPerCm < 10) {
    throw new Error('A referência está curta demais na imagem. Use pelo menos 10 pixels por centímetro e confira a marcação.');
  }
  const area = pixelArea / (pixelsPerCm ** 2);
  if (!Number.isFinite(area) || area <= 0) throw new Error('Não foi possível calcular uma área válida. Confira o contorno e a referência.');
  return area;
}

function parseDay(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Use datas válidas no formato AAAA-MM-DD.');
  }
  const time = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new Error('Há uma data de calendário inválida. Confira os registros.');
  }
  return time / DAY_MS;
}

function fitTheilSen(times, areas) {
  const slopes = [];
  for (let i = 0; i < times.length - 1; i++) {
    for (let j = i + 1; j < times.length; j++) {
      slopes.push((areas[j] - areas[i]) / (times[j] - times[i]));
    }
  }
  const slope = median(slopes);
  const intercept = median(areas.map((area, i) => area - slope * times[i]));
  return { slope, intercept };
}

function percentChange(change, baseline) {
  if (!(baseline > 0)) return null;
  const percent = 100 * change / baseline;
  return Number.isFinite(percent) ? percent : null;
}

/**
 * @param {Array<{date: string, area: number|null}>} rows Mesma lesão, em cm².
 * @returns {{status: string, count: number}} Resultado JSON sem extrapolar datas.
 * count conta datas distintas com área, não fotografias nem registros ausentes.
 */
export function trend(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) {
    throw new Error('Informe uma lista de até 500 medições da mesma lesão.');
  }
  const byDay = new Map();
  let missingCount = 0;
  let measurementCount = 0;
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Há uma medição inválida na lista.');
    const day = parseDay(row.date);
    if (row.area === null || row.area === undefined) { missingCount++; continue; }
    if (typeof row.area !== 'number' || !Number.isFinite(row.area) || row.area < 0 || row.area > MAX_AREA) {
      throw new Error('As áreas precisam ser números finitos e não negativos em cm², ou estar ausentes.');
    }
    if (!byDay.has(day)) byDay.set(day, { day, date: row.date, areas: [] });
    byDay.get(day).areas.push(row.area);
    measurementCount++;
  }
  const days = [...byDay.values()].sort((a, b) => a.day - b.day).map((entry) => ({ ...entry, area: median(entry.areas) }));
  if (days.length > MAX_DATES) throw new Error('Use até 120 datas distintas por análise para manter o cálculo local responsivo.');
  const first = days[0];
  const last = days.at(-1);
  const spanDays = first ? last.day - first.day : 0;
  const result = {
    status: 'insufficient', count: days.length, measurementCount, missingCount,
    duplicateCount: measurementCount - days.length,
    startDate: first?.date ?? null, endDate: last?.date ?? null, spanDays,
    firstAreaCm2: first?.area ?? null, lastAreaCm2: last?.area ?? null,
    observedChangePercent: first ? percentChange(last.area - first.area, first.area) : null,
    slopeCm2PerDay: null, fittedStartCm2: null, fittedEndCm2: null,
    fittedChangeCm2: null, fittedChangePercent: null,
    slopeSensitivityRange: null, medianAbsoluteResidualCm2: null,
    maxResidualRatio: null, duplicateSpreadRatio: null,
    method: 'theil-sen', experimental: true,
    reason: 'insufficient_dates',
    message: 'São necessárias pelo menos três datas distintas com área medida. Valores ausentes não são preenchidos.',
  };
  if (days.length < 3) return result;
  const times = days.map((entry) => entry.day - first.day);
  const areas = days.map((entry) => entry.area);
  const reference = Math.max(first.area > 0 ? first.area : median(areas), 1e-6);
  const { slope, intercept } = fitTheilSen(times, areas);
  const residuals = areas.map((area, i) => Math.abs(area - (intercept + slope * times[i])));
  const leaveOneOut = days.map((_, skip) => fitTheilSen(times.filter((_, i) => i !== skip), areas.filter((_, i) => i !== skip)).slope);
  const lower = Math.min(slope, ...leaveOneOut);
  const upper = Math.max(slope, ...leaveOneOut);
  const duplicateSpreadRatio = Math.max(...days.map((entry) => Math.max(...entry.areas.map((area) => Math.abs(area - entry.area))) / Math.max(entry.area, 1e-6)));
  const maxResidualRatio = Math.max(...residuals) / reference;
  const fittedChange = slope * spanDays;
  Object.assign(result, {
    status: 'uncertain', reason: 'sensitive_trend',
    slopeCm2PerDay: slope, fittedStartCm2: intercept, fittedEndCm2: intercept + fittedChange,
    fittedChangeCm2: fittedChange,
    fittedChangePercent: percentChange(fittedChange, first.area),
    referenceAreaCm2: reference, changeBandCm2: CHANGE_BAND_RATIO * reference,
    slopeSensitivityRange: { min: lower, max: upper },
    medianAbsoluteResidualCm2: median(residuals), maxResidualRatio, duplicateSpreadRatio,
    message: 'As medições não sustentam uma direção estável da área aparente. Confira a marcação e a técnica de fotografia.',
  });
  if (maxResidualRatio > MAX_NOISE_RATIO || duplicateSpreadRatio > MAX_NOISE_RATIO) {
    result.reason = 'inconsistent_measurements';
    return result;
  }
  if (Math.min(result.fittedStartCm2, result.fittedEndCm2) < -reference * 1e-10) {
    result.reason = 'poor_linear_fit';
    return result;
  }
  const band = CHANGE_BAND_RATIO * reference;
  const numericalTolerance = reference * 1e-12;
  const lowerChange = lower * spanDays;
  const upperChange = upper * spanDays;
  if (upperChange < -band - numericalTolerance) result.status = 'decreasing';
  else if (lowerChange > band + numericalTolerance) result.status = 'increasing';
  else if (lowerChange >= -band - numericalTolerance && upperChange <= band + numericalTolerance) result.status = 'stable';
  if (result.status !== 'uncertain') {
    result.reason = 'consistent_apparent_area';
    const descriptions = { decreasing: 'redução', increasing: 'aumento', stable: 'variação pequena' };
    result.message = `As medições mostram ${descriptions[result.status]} da área aparente no período observado. Isso não determina evolução clínica nem confirma cicatrização.`;
  }
  return result;
}
