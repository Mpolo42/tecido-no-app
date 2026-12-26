import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestOutline } from '../src/lib/outline.js';

const point = (x, y) => ({ x, y });
const circlePoints = (cx, cy, radius, count = 24) => Array.from({ length: count }, (_, i) => ({
  x: cx + radius * Math.cos(i * 2 * Math.PI / count),
  y: cy + radius * Math.sin(i * 2 * Math.PI / count),
}));
const meanRadius = (points, cx, cy) => points.reduce((sum, p) => sum + Math.hypot(p.x - cx, p.y - cy), 0) / points.length;
const polygonArea = (points) => Math.abs(points.reduce((sum, a, i) => {
  const b = points[(i + 1) % points.length];
  return sum + a.x * b.y - b.x * a.y;
}, 0)) / 2;

/** Browser canvas substitute. Pixels are generated, sampled and discarded in RAM. */
function withCanvas(fn, { tainted = false, noContext = false } = {}) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  class SyntheticCanvas {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() {
      if (noContext) return null;
      let image;
      return {
        drawImage(source) { image = source; },
        getImageData: () => {
          if (tainted) throw new Error('sensitive-image-url-must-not-escape');
          const pixels = new Uint8ClampedArray(this.width * this.height * 4);
          for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
            const rgba = image.pixel((x + 0.5) * image.naturalWidth / this.width, (y + 0.5) * image.naturalHeight / this.height);
            const offset = 4 * (y * this.width + x);
            pixels.set(rgba, offset);
          }
          return { data: pixels };
        },
      };
    }
  }
  Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, writable: true, value: SyntheticCanvas });
  try { return fn(); }
  finally {
    if (prior) Object.defineProperty(globalThis, 'OffscreenCanvas', prior);
    else delete globalThis.OffscreenCanvas;
  }
}

function circleImage({ width = 160, height = 160, cx = width / 2, cy = height / 2,
  radius = 35, foreground = [95, 20, 45], background = [185, 165, 140], alpha = 255, texture = false } = {}) {
  return {
    naturalWidth: width, naturalHeight: height, complete: true,
    pixel(x, y) {
      const inside = Math.hypot(x - cx, y - cy) < radius;
      const rgb = inside ? foreground : background;
      const noise = texture ? ((Math.floor(x) * 13 + Math.floor(y) * 17) % 11) - 5 : 0;
      return [...rgb.map((value) => Math.max(0, Math.min(255, value + noise))), alpha];
    },
  };
}

test('returns a synchronous, new contour of the same size/order in original pixel coordinates', () => withCanvas(() => {
  const image = circleImage();
  const input = circlePoints(80, 80, 36);
  const before = structuredClone(input);
  const result = suggestOutline(image, input);
  assert.ok(Array.isArray(result));
  assert.equal(result.length, input.length);
  assert.notEqual(result, input);
  assert.deepEqual(input, before);
  result.forEach((p, i) => {
    assert.notEqual(p, input[i]);
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.x >= 0 && p.x <= image.naturalWidth && p.y >= 0 && p.y <= image.naturalHeight);
    assert.ok(Math.hypot(p.x - input[i].x, p.y - input[i].y) <= 6 + 1e-10);
  });
  assert.ok(Math.abs(meanRadius(result, 80, 80) - 35) < Math.abs(meanRadius(input, 80, 80) - 35));
}));

test('can move a slightly interior manual trace outward instead of always shrinking', () => withCanvas(() => {
  const input = circlePoints(80, 80, 34);
  const result = suggestOutline(circleImage(), input);
  assert.ok(meanRadius(result, 80, 80) > 34);
  assert.ok(Math.abs(meanRadius(result, 80, 80) - 35) < 1);
}));

test('learns the foreground from the trace rather than from a fixed red/dark colour rule', () => withCanvas(() => {
  const image = circleImage({ foreground: [205, 210, 225], background: [25, 60, 105] });
  const input = circlePoints(80, 80, 36);
  const result = suggestOutline(image, input);
  assert.ok(Math.abs(meanRadius(result, 80, 80) - 35) < 1);
}));

test('is deterministic and tolerates small synthetic colour variation', () => withCanvas(() => {
  const image = circleImage({ texture: true });
  const input = circlePoints(80, 80, 36);
  assert.deepEqual(suggestOutline(image, input), suggestOutline(image, input));
}));

test('preserves clockwise/counterclockwise ordering and explicit closing vertex', () => withCanvas(() => {
  const image = circleImage();
  const input = circlePoints(80, 80, 36);
  const closed = [...input, { ...input[0] }];
  const result = suggestOutline(image, closed);
  assert.equal(result.length, closed.length);
  assert.deepEqual(result[0], result.at(-1));
  assert.notEqual(result[0], result.at(-1));
  const forward = suggestOutline(image, input);
  const reverse = suggestOutline(image, [...input].reverse()).reverse();
  forward.forEach((p, i) => {
    assert.ok(Math.hypot(p.x - reverse[i].x, p.y - reverse[i].y) < 1e-8);
  });
}));

test('rescales working pixels back to original coordinates and respects a small relative movement cap', () => withCanvas(() => {
  const image = circleImage({ width: 640, height: 640, radius: 140 });
  const input = circlePoints(320, 320, 144);
  const result = suggestOutline(image, input);
  const cap = Math.min(6, 0.04 * Math.sqrt(polygonArea(input) / 4), 0.025 * 320) * 2;
  result.forEach((p, i) => assert.ok(Math.hypot(p.x - input[i].x, p.y - input[i].y) <= cap + 1e-8));
  assert.ok(meanRadius(result, 320, 320) > 130);
  assert.ok(Math.abs(meanRadius(result, 320, 320) - 140) < 4);
}));

test('handles a non-square original image without changing original-coordinate scale', () => withCanvas(() => {
  const image = circleImage({ width: 641, height: 481, cx: 320, cy: 240, radius: 140 });
  const input = circlePoints(320, 240, 144);
  const result = suggestOutline(image, input);
  assert.ok(Math.abs(meanRadius(result, 320, 240) - 140) < 4);
  assert.equal(result.length, input.length);
}));

test('rejects uniform colours and weak separation instead of inventing a border', () => withCanvas(() => {
  const input = circlePoints(80, 80, 36);
  assert.throws(() => suggestOutline(circleImage({ foreground: [120, 120, 120], background: [120, 120, 120] }), input), /separação/);
  assert.throws(() => suggestOutline(circleImage({ foreground: [120, 120, 120], background: [122, 122, 122] }), input), /separação/);
}));

test('rejects pseudo-labels that do not match a locally supported boundary near the manual contour', () => withCanvas(() => {
  // The seed is deliberately far from the real edge: a bounded suggestion cannot rescue it.
  assert.throws(() => suggestOutline(circleImage(), circlePoints(80, 80, 44)), /separação|contraste/);
}));

test('rejects transparent regions with too few usable local examples', () => withCanvas(() => {
  assert.throws(() => suggestOutline(circleImage({ alpha: 0 }), circlePoints(80, 80, 36)), /poucos exemplos/);
}));

test('rejects incomplete images, missing dimensions and unsupported image sizes', () => {
  const input = circlePoints(80, 80, 36);
  for (const image of [null, {}, { naturalWidth: 160, naturalHeight: 160, complete: false },
    { naturalWidth: 10, naturalHeight: 160 }, { naturalWidth: Infinity, naturalHeight: 160 },
    { naturalWidth: 160.5, naturalHeight: 160 }, { naturalWidth: 1_000_001, naturalHeight: 160 }]) {
    assert.throws(() => suggestOutline(image, input), /imagem carregada/);
  }
});

test('rejects invalid contours before reading canvas pixels', () => {
  const image = circleImage();
  const invalid = [
    null, [], [point(0, 0), point(1, 1)],
    [point(40, 40), point(100, 100), point(40, 100), point(100, 40)],
    [point(40, 40), point(100, 40), point(100, 100), point(40, 40), point(40, 100)],
    [point(40, 40), point(100, 40), point(60, 40), point(60, 100), point(40, 100)],
    [point(40, 40), point(80, 40), point(120, 40)],
    [point(-1, 40), point(100, 40), point(80, 100)],
    [point(NaN, 40), point(100, 40), point(80, 100)],
    [point(40, '40'), point(100, 40), point(80, 100)],
    Array.from({ length: 258 }, (_, i) => point(i / 3, 40)),
  ];
  for (const input of invalid) assert.throws(() => suggestOutline(image, input), /contorno|vértice|coordenadas|borda/);
});

test('rejects cropped or very small contours rather than training from missing neighbourhoods', () => withCanvas(() => {
  assert.throws(() => suggestOutline(circleImage(), circlePoints(80, 80, 5)), /pequeno|insuficiente/);
  assert.throws(() => suggestOutline(circleImage(), circlePoints(36, 80, 36)), /limite da foto/);
}));

test('handles absent/tainted canvas access with a Portuguese error and no underlying URL leakage', () => {
  const image = circleImage(); const input = circlePoints(80, 80, 36);
  withCanvas(() => {
    assert.throws(() => suggestOutline(image, input), (error) => {
      assert.match(error.message, /ler a foto local/);
      assert.doesNotMatch(error.message, /sensitive-image-url/);
      return true;
    });
  }, { tainted: true });
  withCanvas(() => assert.throws(() => suggestOutline(image, input), /ler a foto local/), { noContext: true });
});

test('a failed suggestion leaves all original manual vertices untouched', () => withCanvas(() => {
  const image = circleImage({ foreground: [120, 120, 120], background: [120, 120, 120] });
  const input = circlePoints(80, 80, 36);
  const before = structuredClone(input);
  assert.throws(() => suggestOutline(image, input));
  assert.deepEqual(input, before);
}));
