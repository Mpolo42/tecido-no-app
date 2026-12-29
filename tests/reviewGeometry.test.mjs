import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReview, reviewedArea, suggestAt, validVisit } from '../src/lib/reviewGeometry.js';
import { estimateArea, polygonAreaPx } from '../src/lib/woundTrend.js';

const point = (x, y) => ({ x, y });
const image = { width: 300, height: 400 };
const square = [point(10, 10), point(110, 10), point(110, 110), point(10, 110)];
const ruler = [point(10, 0), point(110, 0)];
const review = { ...image, points: square, reference: null, scale: [], assisted: false, visit: '' };

test('unscaled reviews validate the contour and never invent a physical measurement', () => {
  assert.equal(polygonAreaPx(square, image.width, image.height), 10000);
  assert.equal(reviewedArea(review), null);
  assert.deepEqual(prepareReview(review, image), { area: null, review });
  for (const invalid of [{ scale: ruler }, { reference: 1 }, { reference: undefined }, { reference: 0 }, { scale: null }]) {
    assert.throws(() => reviewedArea({ ...review, ...invalid }));
  }
});

test('scaling an already validated polygon preserves the original planimetry formula', () => {
  const concave = [point(20, 20), point(60, 20), point(60, 40), point(40, 40), point(40, 60), point(20, 60)];
  for (const points of [square, [...square].reverse(), [...square, square[0]], concave]) {
    const pixels = polygonAreaPx(points, image.width, image.height);
    for (const reference of [1, 2]) {
      const expected = pixels / (100 / reference) ** 2;
      assert.equal(estimateArea(points, ruler, image.width, image.height, reference), expected);
      const scaled = { ...review, points, reference, scale: ruler };
      const savedPoints = points.at(-1) === points[0] ? points.slice(0, -1) : points;
      assert.deepEqual(prepareReview(scaled, image), { area: expected, review: { ...scaled, points: savedPoints } });
    }
  }
});

test('crossing, repeated, touching, out-of-bounds and degenerate shapes cannot be saved in either mode', () => {
  for (const points of [
    [], [square[0], square[1]], [square[0], square[2], square[1], square[3]],
    [square[0], square[1], square[0], square[3]], [...square, point(40, 10)],
    [point(0, 0), point(5, 5), point(20, 20)], [point(0, 0), point(1, 0), point(1, 1)],
    [point(400, 5), ...square], [point(Infinity, 10), ...square], [...square, null],
    Array.from({ length: 257 }, (_, i) => point(100 + 50 * Math.cos(i / 41), 100 + 50 * Math.sin(i / 41))),
  ]) {
    assert.throws(() => reviewedArea({ ...review, points }));
    assert.throws(() => reviewedArea({ ...review, scale: ruler, reference: 1, points }));
  }
});

test('restored reviews must belong to the original dimensions and be serialized without extra data', () => {
  const enriched = { ...review, visit: 'V1234', assisted: true, points: square.map(p => ({ ...p, note: 'x' })), preview: 'ignored' };
  const payload = prepareReview(enriched, image);
  assert.deepEqual(payload, { review: { ...review, visit:'V1234', assisted: true }, area: null });
  payload.review.points[0].x = 0;
  assert.equal(enriched.points[0].x, 10);
  assert.throws(() => prepareReview(enriched, { ...image, width: 301 }));
  assert.throws(() => prepareReview(enriched, { ...image, height: 399 }));
  assert.throws(() => prepareReview({ ...review, assisted: 1 }, image));
});

test('optional visit reference permits only uppercase V and 4 to 8 digits', () => {
  for (const visit of ['', 'V0042', 'V12345678']) assert.equal(validVisit(visit), true);
  for (const visit of [null, undefined, 42, 'V123', 'V123456789', 'v1234', ' V1234', 'V1234\n', 'Texto', 'V12 34']) {
    assert.equal(validVisit(visit), false);
    assert.throws(() => prepareReview({ ...review, visit }, image));
  }
});

test('the editor rejects dimensions or measured areas outside storage limits', () => {
  const huge = { width: 10000, height: 5000 };
  assert.throws(() => prepareReview({ ...review, ...huge }, huge), /resolução/);
  assert.throws(() => reviewedArea({
    points: [point(0, 0), point(1500, 0), point(1500, 1000), point(0, 1000)],
    scale: [point(0, 0), point(10, 0)], reference: 1, width: 1500, height: 1000,
  }), /faixa/);
});

test('assistant resizes locally, projects the selected center and restores both axes independently', t => {
  const canvas = { getContext: () => ({ drawImage() {}, getImageData: (x,y,width,height) => ({ width, height }) }) };
  const old = globalThis.document;
  globalThis.document = { createElement: () => canvas };
  t.after(() => { if (old) globalThis.document = old; else delete globalThis.document; });
  const img = { naturalWidth: 1531, naturalHeight: 2048 };
  const points = suggestAt(img, point(765.5, 1024), (frame, seed) => {
    assert.deepEqual(frame, { width: 598, height: 800 });
    assert.deepEqual(seed, point(299, 400));
    return { points: [point(0, 0), point(299, 400), point(0, 800)] };
  });
  assert.deepEqual(points, [point(0, 0), point(765.5, 1024), point(0, 2048)]);
  assert.equal(canvas.width, 0);
  assert.equal(canvas.height, 0);
  for (const invalid of [{ issue: 'low' }, null, { points: [point(0,0), point(2,0), point(603,20)] }]) {
    assert.throws(() => suggestAt(img, null, () => invalid));
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
  }
});
