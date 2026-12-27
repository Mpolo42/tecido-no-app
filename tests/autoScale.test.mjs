import test from 'node:test';
import assert from 'node:assert/strict';
import { detectScale } from '../src/lib/autoScale.js';

function frame(width = 320, height = 224, rgb = false) {
  const channels = rgb ? 3 : 4;
  const data = new Uint8ClampedArray(width * height * channels).fill(255);
  for (let j = 0; j < data.length; j += channels) data.set([164, 93, 74], j);
  return { data, width, height };
}

function mark(image, { x = 97.25, y = 104.25, side = 72, angle = 0, ratio = 1,
  shear = 0, perspective = 0, core = 0.15, hole = 0.35, border = 0.70,
  noise = 0, dark = 13, bright = 241, shift = 0, antialias = false } = {}) {
  const { data, width, height } = image;
  const channels = data.length / (width * height);
  const c = Math.cos(angle), s = Math.sin(angle);
  const subdiv = antialias ? 3 : 1;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      let sum = 0, samples = 0;
      for (let j = 0; j < subdiv; j++) for (let i = 0; i < subdiv; i++) {
        const dx = (col + (i + 0.5) / subdiv - x) / side;
        const dy = (row + (j + 0.5) / subdiv - y) / side;
        const v = (dy * c - dx * s) / ratio;
        const u = (dx * c + dy * s + v * shear) / (1 + v * perspective);
        const r = Math.max(Math.abs(u), Math.abs(v));
        if (r > border) continue;
        const inner = Math.max(Math.abs(u - shift), Math.abs(v)) < core;
        sum += inner || (r >= hole && r < 0.5) ? dark : bright;
        samples++;
      }
      if (samples) {
        const b = channels * (row * width + col);
        const gray = sum / samples + noise * Math.sin(228.11 * row + 11.63 * col);
        data[b] = gray + noise * 0.15;
        data[b + 1] = gray;
        data[b + 2] = gray - noise * 0.15;
      }
    }
  }
  return image;
}

test('detects an isolated 20 mm reference, preserves RGBA pixels and returns original coordinates', () => {
  const image = mark(frame(), { x: 95, y: 96, side: 80 });
  const original = image.data.slice();
  const scale = detectScale(image);
  assert.ok(scale);
  assert.ok(Math.abs(scale.pixelsPerCm - 40) < 0.1);
  assert.ok(Math.abs(scale.sizePx - 80) < 0.1);
  assert.ok(Math.hypot(scale.center.x - 95, scale.center.y - 96) < 0.1);
  assert.deepEqual(image.data, original);
});

test('rotation, noninteger positions and mild noise across sizes retain calibration', () => {
  for (const side of [32, 39, 52.75, 74, 99]) {
    for (const angle of [0, 0.1, 0.39, Math.PI / 4, 1.21, 2.35]) {
      const scale = detectScale(mark(frame(), { side, angle, noise: 19, antialias: true }));
      assert.ok(scale, 'missing side=' + side + ', angle=' + angle);
      assert.ok(Math.abs(scale.sizePx / side - 1) < 0.025);
      assert.ok(Math.hypot(scale.center.x - 97.25, scale.center.y - 104.25) < 1);
    }
  }
});

test('accepts opaque RGB channels and unambiguous bright and dark levels', () => {
  const pic = mark(frame(300, 240, true), { angle: 0.5, dark: 48, bright: 201, noise: 10 });
  assert.ok(Math.abs(detectScale(pic).pixelsPerCm - 36) < 0.6);
});

test('rejects missing and multiple markers', () => {
  assert.equal(detectScale(frame()), null);
  const two = mark(mark(frame(), { x: 80 }), { x: 235, side: 57, angle: 0.32 });
  assert.equal(detectScale(two), null);
});

test('rejects cropped, undersized, low-contrast or inconsistent geometry', () => {
  for (const options of [
    { side: 24 }, { x: 23 }, { y: 41 }, { ratio: 0.8 }, { shear: 0.2 },
    { perspective: 0.34 }, { dark: 99, bright: 171 }, { core: 0 }, { core: 0.23 },
    { hole: 0.28 }, { shift: 0.08 }, { border: 0.53 },
  ]) assert.equal(detectScale(mark(frame(), options)), null, JSON.stringify(options));
});

test('rejects transparent, malformed or excessively large input without throwing', () => {
  const pic = mark(frame());
  pic.data[3] = 0;
  for (const image of [
    pic, undefined, null, {}, { ...pic, data: new Uint8Array(60) },
    { ...pic, width: 4.5 }, { ...pic, height: 4097 }, { ...pic, data: {} },
  ]) assert.equal(detectScale(image), null);
});
