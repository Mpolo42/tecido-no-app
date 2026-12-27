/**
 * Reconhece o marcador quadrado de 20 mm (anel branco de 14 mm e núcleo
 * preto de 6 mm). A detecção não comprova o tamanho de impressão nem a
 * distância à câmera. É preciso conferir a impressão e usar o mesmo plano.
 * Os limiares são filtros experimentais de qualidade geométrica e contraste.
 */
const MIN_SIDE = 32;
const MIN_AREA = Math.floor(MIN_SIDE ** 2 * 0.42);

function inspectRing(indices, count, light, width, height) {
  let x = 0, y = 0;
  for (let i = 0; i < count; i++) {
    x += indices[i] % width;
    y += Math.floor(indices[i] / width);
  }
  x = x / count + 0.5;
  y = y / count + 0.5;

  // The phase of the fourth complex moment gives the square's orientation
  // modulo 90°. The second moment estimates its side before edge refinement.
  let radius2 = 0, real = 0, imag = 0;
  for (let i = 0; i < count; i++) {
    const u = indices[i] % width + 0.5 - x;
    const v = Math.floor(indices[i] / width) + 0.5 - y;
    const a = u * u - v * v, b = 2 * u * v;
    radius2 += u * u + v * v;
    real += a * a - b * b;
    imag += 2 * a * b;
  }
  const estimate = Math.sqrt(6 * radius2 / (count * (1 + 0.7 ** 2)));
  const fraction = count / estimate ** 2;
  if (estimate < MIN_SIDE - 2 || estimate > Math.min(width, height) ||
      fraction < 0.42 || fraction > 0.6) return null;
  const angle = Math.atan2(-imag, -real) / 4;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const read = (u, v) => {
    const px = x - 0.5 + u * cos - v * sin;
    const py = y - 0.5 + u * sin + v * cos;
    const col = Math.floor(px), row = Math.floor(py);
    if (col < 0 || row < 0 || col >= width - 1 || row >= height - 1) return NaN;
    const j = row * width + col, dx = px - col, dy = py - row;
    return (1 - dy) * ((1 - dx) * light[j] + dx * light[j + 1]) +
      dy * ((1 - dx) * light[j + width] + dx * light[j + width + 1]);
  };

  // Probe all edges. Reject a trapezoid, shear or a rectangle rather than
  // pretending that one physical reference can correct for perspective.
  const edges = [];
  for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const crossings = [];
    for (let i = -5; i <= 5; i++) {
      const t = i * estimate * 0.077;
      const at = r => read(u * r - v * t, v * r + u * t);
      const dark = at(estimate * 0.423);
      const bright = at(estimate * 0.595);
      if (!(bright - dark >= 85)) return null;
      const threshold = (dark + bright) / 2;
      let low = estimate * 0.423, high = estimate * 0.595;
      for (let j = 0; j < 10; j++) {
        const mid = (high + low) / 2;
        if (at(mid) < threshold) low = mid;
        else high = mid;
      }
      crossings.push((high + low) / 2);
    }
    if (Math.max(...crossings) - Math.min(...crossings) > Math.max(1.4, estimate * 0.04)) return null;
    edges.push(crossings.reduce((sum, n) => sum + n, 0) / crossings.length);
  }
  const horizontal = edges[0] + edges[1], vertical = edges[2] + edges[3];
  const sizePx = Math.sqrt(horizontal * vertical);
  if (sizePx < MIN_SIDE - 0.4 || Math.abs(horizontal - vertical) > 0.055 * sizePx ||
      Math.abs(sizePx - estimate) > sizePx * 0.05) return null;
  const shiftX = (edges[0] - edges[1]) / 2, shiftY = (edges[2] - edges[3]) / 2;
  x += shiftX * cos - shiftY * sin;
  y += shiftX * sin + shiftY * cos;

  // Validate the complete nested pattern, including the white quiet zone.
  // Ignore samples within a pixel of printed edges to tolerate resampling.
  const margin = Math.max(0.016, 1 / sizePx);
  const samples = [0, 0, 0, 0], misses = [0, 0, 0, 0], sums = [0, 0, 0, 0];
  for (let j = -32; j <= 32; j++) {
    for (let i = -32; i <= 32; i++) {
      const r = Math.max(Math.abs(i), Math.abs(j)) / 50;
      if (Math.abs(r - 0.15) < margin || Math.abs(r - 0.35) < margin || Math.abs(r - 0.5) < margin) continue;
      const band = r < 0.15 ? 0 : r < 0.35 ? 1 : r < 0.5 ? 2 : 3;
      const value = read(i * sizePx / 50, j * sizePx / 50);
      if (!Number.isFinite(value)) return null;
      samples[band]++;
      sums[band] += value;
      if (band % 2 ? value < 146 : value > 115) misses[band]++;
    }
  }
  if (misses.some((n, i) => n > samples[i] * 0.025)) return null;
  const means = sums.map((n, i) => n / samples[i]);
  if (Math.min(means[1], means[3]) - Math.max(means[0], means[2]) < 105) return null;
  return { pixelsPerCm: sizePx / 2, center: { x, y }, sizePx };
}

/** Returns null if the frame is invalid or a single reliable marker is not found. */
export function detectScale(image) {
  const { data, width, height } = image ?? {};
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < MIN_SIDE ||
      Math.max(width, height) > 4096 || width * height > 8_000_000 ||
      !(data instanceof Uint8ClampedArray || data instanceof Uint8Array)) return null;
  const n = width * height, channels = data.length / n;
  if (channels !== 4 && channels !== 3) return null;
  const light = new Uint8Array(n), mask = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += channels) {
    if (channels === 4 && data[j + 3] < 250) return null;
    const r = data[j], g = data[j + 1], b = data[j + 2];
    const gray = (77 * r + 150 * g + 29 * b) >> 8;
    light[i] = gray;
    if (gray < 128 && Math.max(r, g, b) - Math.min(r, g, b) < 78) mask[i] = 1;
  }
  const indices = new Int32Array(n);
  let result = null;
  for (let start = 0; start < n; start++) {
    if (!mask[start]) continue;
    let count = 1, clipped = false;
    indices[0] = start;
    mask[start] = 0;
    for (let k = 0; k < count; k++) {
      const i = indices[k], col = i % width;
      if (col === 0 || col === width - 1 || i < width || i >= n - width) clipped = true;
      if (col > 0 && mask[i - 1]) { mask[i - 1] = 0; indices[count++] = i - 1; }
      if (col < width - 1 && mask[i + 1]) { mask[i + 1] = 0; indices[count++] = i + 1; }
      if (i >= width && mask[i - width]) { mask[i - width] = 0; indices[count++] = i - width; }
      if (i < n - width && mask[i + width]) { mask[i + width] = 0; indices[count++] = i + width; }
    }
    if (clipped || count < MIN_AREA) continue;
    const candidate = inspectRing(indices, count, light, width, height);
    if (candidate) {
      if (result) return null;
      result = candidate;
    }
  }
  return result;
}
