import test from 'node:test';
import assert from 'node:assert/strict';
import { detectContour } from '../src/lib/autoContour.js';
import { detectScale } from '../src/lib/autoScale.js';

// Only synthetic rasters. Neither the masks nor the engineering cutoffs have
// been validated on wounds, and synthetic areas are not clinical accuracy.
const standardScale = { center: { x: 90, y: 240 }, pixelsPerCm: 40, sizePx: 80 };
const typical = { x: 320, y: 240, rx: 65, ry: 45 };

function fixture({
  width = 640, height = 480, fg = [149, 46, 50], bg = [201, 146, 115],
  shapes = [typical], noise = 0, softness = 0, scale = standardScale, hole = false,
} = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let coverage = 0;
    for (const s of shapes) {
      const norm = Math.sqrt(((x + 0.5 - s.x) / s.rx) ** 2 + ((y + 0.5 - s.y) / s.ry) ** 2);
      const level = softness ? 0.5 + (1 - norm) * s.ry / softness : +(norm < 1);
      coverage = Math.max(coverage, Math.min(level, 1));
    }
    if (hole && (x - 320) ** 2 + (y - 240) ** 2 < 12 ** 2) coverage = 0;
    const extent = Math.max(Math.abs(x + 0.5 - scale.center.x), Math.abs(y + 0.5 - scale.center.y)) / scale.sizePx;
    const index = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) {
      const jitter = (((x * 17 + y * 41 + k * 23) % 31) - 15) / 15 * noise;
      data[index + k] = extent <= 0.7 ? (extent < 0.15 || (extent > 0.35 && extent <= 0.5) ? 0 : 255)
        : bg[k] * (1 - coverage) + fg[k] * coverage + jitter;
    }
    data[index + 3] = 255;
  }
  return { data, width, height };
}

function checkResult(result, expected) {
  assert.ok(result);
  const target = Math.PI * expected.rx * expected.ry;
  assert.ok(Math.abs(result.areaPx - target) < target * 0.055);
  assert.ok(Math.abs(result.center.x - expected.x) < 2);
  assert.ok(Math.abs(result.center.y - expected.y) < 2);
  assert.ok(result.points.length > 12);
  const { points } = result;
  const signedArea = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    assert.ok(Math.abs(p.x - expected.x) <= expected.rx + 3);
    assert.ok(Math.abs(p.y - expected.y) <= expected.ry + 3);
    return sum + p.x * q.y - p.y * q.x;
  }, 0) / 2;
  assert.equal(signedArea, result.areaPx);
}

test('automatic region returns the same pixel area as its visible boundary', () => {
  const image = fixture();
  const before = image.data.slice();
  const first = detectContour(image, standardScale);
  checkResult(first, typical);
  assert.deepEqual(detectContour(image, standardScale), first);
  assert.deepEqual(image.data, before);
});

test('automatic calibration and contour preserve the physical area under optical zoom', () => {
  const estimates = [0.75, 1, 1.25].map(zoom => {
    const scale = { ...standardScale, sizePx: zoom * 80, pixelsPerCm: zoom * 40 };
    const shape = { ...typical, rx: typical.rx * zoom, ry: typical.ry * zoom };
    const image = fixture({ scale, shapes: [shape] });
    const measured = detectScale(image);
    assert.ok(measured);
    const result = detectContour(image, measured);
    checkResult(result, shape);
    return result.areaPx / measured.pixelsPerCm ** 2;
  });
  assert.ok(Math.max(...estimates) / Math.min(...estimates) < 1.04);
});

test('different brightness and chromaticity including reversed classes do not use a red cutoff', () => {
  for (const [bg, fg] of [
    [[231, 188, 155], [170, 60, 51]],
    [[102, 67, 50], [152, 42, 64]],
    [[74, 48, 36], [170, 66, 86]],
    [[100, 37, 43], [194, 147, 128]],
    [[165, 124, 98], [69, 89, 151]],
  ]) checkResult(detectContour(fixture({ bg, fg, noise: 6 }), standardScale), typical);
});

test('area uses source pixels, tolerates mild antialiasing and a centered offset', () => {
  for (const shape of [
    { x: 294, y: 214, rx: 39, ry: 32 },
    { x: 359, y: 262, rx: 78, ry: 69 },
    { x: 320, y: 240, rx: 86, ry: 33 },
  ]) checkResult(detectContour(fixture({ shapes: [shape], softness: 2, noise: 4 }), standardScale), shape);
});

test('downsampling in portrait and on the largest supported side keeps absolute coordinates', () => {
  const scale = { center: { x: 228, y: 113 }, pixelsPerCm: 36, sizePx: 72 };
  const shape = { x: 225, y: 390, rx: 62, ry: 52 };
  checkResult(detectContour(fixture({ width: 459, height: 800, shapes: [shape], scale }), scale), shape);
});

test('no foreground and mild illumination variation are inconclusive even when a marker is present', () => {
  assert.equal(detectContour(fixture({ shapes: [] }), standardScale), null);
  assert.equal(detectContour(fixture({ fg: [191, 142, 111], noise: 6 }), standardScale), null);
  assert.equal(detectContour(fixture({ fg: [100, 73, 57] }), standardScale), null);
});

test('rejects ambiguous components, even with a dominant center', () => {
  assert.equal(detectContour(fixture({ shapes: [typical, { x: 199, y: 172, rx: 19, ry: 17 }] }), standardScale), null);
  assert.equal(detectContour(fixture({ hole: true }), standardScale), null);
  assert.equal(detectContour(fixture({ shapes: [{ ...typical, rx: 111, ry: 8 }] }), standardScale), null);
});

test('rejects strong blur, underexposed or overexposed background, and transparent central pixels', () => {
  assert.equal(detectContour(fixture({ softness: 27 }), standardScale), null);
  assert.equal(detectContour(fixture({ fg: [12, 4, 5], shapes: [{ ...typical, rx: 28, ry: 21 }] }), standardScale), null);
  for (const bg of [[12, 11, 13], [255, 250, 249]]) {
    assert.equal(detectContour(fixture({ bg }), standardScale), null);
  }
  const image = fixture();
  image.data[(320 + 240 * 640) * 4 + 3] = 0;
  assert.equal(detectContour(image, standardScale), null);
});

test('rejects a displaced, tiny, partly cropped, oversized, or marker-obscured region', () => {
  for (const shape of [
    { ...typical, x: 424 },
    { ...typical, rx: 7, ry: 9 },
    { ...typical, y: 60, ry: 190 },
    { ...typical, rx: 192, ry: 161 },
  ]) assert.equal(detectContour(fixture({ shapes: [shape] }), standardScale), null);
  const scale = { ...standardScale, center: { x: 223, y: 240 } };
  assert.equal(detectContour(fixture({ scale }), scale), null);
});

test('invalid dimensions, buffer and uncalibrated marker produce no contour', () => {
  const valid = fixture();
  for (const invalid of [null, {}, { ...valid, width: 640.5 }, { ...valid, height: 130 },
    { ...valid, width: 1000 }, { ...valid, data: new Uint8ClampedArray(10) }]) {
    assert.equal(detectContour(invalid, standardScale), null);
  }
  for (const scale of [null, {}, { ...standardScale, sizePx: NaN }, { ...standardScale, pixelsPerCm: -1 },
    { ...standardScale, center: { x: 0, y: -1 } }, { ...standardScale, sizePx: 40 }]) {
    assert.equal(detectContour(valid, scale), null);
  }
});
