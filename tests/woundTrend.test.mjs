import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateArea, trend } from '../src/lib/woundTrend.js';

const point = (x, y) => ({ x, y });
const ruler = [point(0, 0), point(10, 0)];
const square = [point(10, 10), point(30, 10), point(30, 30), point(10, 30)];
const approximate = (actual, expected, tolerance = 1e-10) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} deveria ser aproximadamente ${expected}`);
};
const rows = (areas, dayOffsets = areas.map((_, i) => i * 7)) => areas.map((area, i) => ({
  date: new Date(Date.UTC(2024, 0, 1) + dayOffsets[i] * 86_400_000).toISOString().slice(0, 10), area,
}));

test('converts a square pixel contour into apparent cm² using a one-centimetre ruler', () => {
  approximate(estimateArea(square, ruler, 100, 100), 4);
  approximate(estimateArea(square, [point(0, 0), point(20, 0)], 100, 100), 1);
  approximate(estimateArea(square, [point(0, 0), point(10, 10)], 100, 100), 2);
});

test('accepts either contour orientation, explicit closure and image borders without mutating input', () => {
  const closed = [...square, square[0]];
  const before = structuredClone(closed);
  approximate(estimateArea(closed, ruler, 100, 100), 4);
  approximate(estimateArea([...square].reverse(), ruler, 100, 100), 4);
  approximate(estimateArea([point(0, 0), point(100, 0), point(100, 100), point(0, 100)], ruler, 100, 100), 100);
  assert.deepEqual(closed, before);
});

test('handles triangles, concave simple polygons and a forward collinear vertex', () => {
  approximate(estimateArea([point(0, 0), point(20, 0), point(0, 20)], ruler, 100, 100), 2);
  const concave = [point(0, 0), point(30, 0), point(30, 10), point(10, 10), point(10, 30), point(0, 30)];
  approximate(estimateArea(concave, ruler, 100, 100), 5);
  approximate(estimateArea([point(0, 0), point(10, 0), point(20, 0), point(20, 20), point(0, 20)], ruler, 100, 100), 4);
});

test('is invariant under coordinate translation and joint image/ruler scaling', () => {
  const translated = square.map(({ x, y }) => point(x + 900_000, y + 900_000));
  approximate(estimateArea(translated, ruler, 1_000_000, 1_000_000), 4);
  approximate(estimateArea(square.map(({ x, y }) => point(2 * x, 2 * y)), [point(0, 0), point(20, 0)], 200, 200), 4);
});

test('rejects crossing contours even when their signed area is not zero', () => {
  const crossing = [point(0, 0), point(40, 40), point(0, 40), point(30, 0)];
  assert.throws(() => estimateArea(crossing, ruler, 100, 100), /cruza|toca/);
  assert.throws(() => estimateArea([point(0, 0), point(30, 30), point(0, 30), point(30, 0)], ruler, 100, 100), /cruza|toca/);
});

test('rejects a non-adjacent vertex touching an edge, repeated vertices and backtracking edges', () => {
  const touching = [point(0, 0), point(40, 0), point(40, 40), point(20, 0), point(0, 40)];
  assert.throws(() => estimateArea(touching, ruler, 100, 100), /cruza|toca/);
  assert.throws(() => estimateArea([point(0, 0), point(40, 0), point(40, 40), point(0, 0), point(0, 40)], ruler, 100, 100), /repetidos|cruza|toca/);
  assert.throws(() => estimateArea([point(0, 0), point(30, 0), point(10, 0), point(10, 20), point(0, 20)], ruler, 100, 100), /volta|cruza|toca/);
});

test('rejects degenerate, too small and underspecified contours', () => {
  for (const invalid of [null, [], [point(0, 0), point(10, 0)], [point(0, 0), point(10, 0), point(20, 0)], [point(0, 0), point(1, 0), point(1, 1)]]) {
    assert.throws(() => estimateArea(invalid, ruler, 100, 100), /contorno|vértices/);
  }
});

test('rejects invalid dimensions, points outside the image, nonnumeric or nonfinite coordinates', () => {
  for (const [width, height] of [[0, 100], [100, -1], [20.5, 100], [Infinity, 100], [1_000_001, 100], ['100', 100]]) {
    assert.throws(() => estimateArea(square, ruler, width, height), /dimensões/);
  }
  for (const invalid of [point(-1, 0), point(101, 0), point(0, 101), point(NaN, 1), point(Infinity, 0), point('0', 0), null]) {
    assert.throws(() => estimateArea([invalid, ...square], ruler, 100, 100), /coordenadas/);
  }
});

test('rejects a missing, coincident, sub-resolution or out-of-image ruler', () => {
  for (const invalid of [null, [], [point(0, 0)], [point(0, 0), point(0, 0)], [point(0, 0), point(9.99, 0)]]) {
    assert.throws(() => estimateArea(square, invalid, 100, 100), /referência/);
  }
  assert.throws(() => estimateArea(square, [point(-1, 0), point(20, 0)], 100, 100), /coordenadas/);
  assert.throws(() => estimateArea(square, [point(0, 0), point(10, 0), point(20, 0)], 100, 100), /dois pontos/);
});

test('enforces bounded local work instead of allowing unbounded contour inputs', () => {
  assert.throws(() => estimateArea(Array.from({ length: 1002 }, (_, i) => point(i, 0)), ruler, 2000, 100), /1\.000/);
});

test('requires three distinct dates with measured area and does not impute absent values', () => {
  const empty = trend([]);
  assert.equal(empty.status, 'insufficient');
  assert.equal(empty.count, 0);
  assert.equal(empty.slopeCm2PerDay, null);
  assert.equal(empty.startDate, null);
  const result = trend([...rows([10, null, 8]), { date: '2024-02-01' }, { date: '2024-01-01', area: 11 }]);
  assert.equal(result.status, 'insufficient');
  assert.equal(result.count, 2);
  assert.equal(result.measurementCount, 3);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.missingCount, 2);
  assert.equal(result.firstAreaCm2, 10.5);
  assert.equal(result.endDate, '2024-01-15');
});

test('fits genuine Theil–Sen slope and intercept against irregular elapsed days', () => {
  const result = trend(rows([2, 8, 22], [0, 3, 10]));
  assert.equal(result.status, 'increasing');
  assert.equal(result.count, 3);
  assert.equal(result.spanDays, 10);
  approximate(result.slopeCm2PerDay, 2);
  approximate(result.fittedStartCm2, 2);
  approximate(result.fittedEndCm2, 22);
  approximate(result.fittedChangeCm2, 20);
  approximate(result.fittedChangePercent, 1000);
  assert.deepEqual(result.slopeSensitivityRange, { min: 2, max: 2 });
});

test('identifies consistent apparent decrease without claiming healing or making a forecast', () => {
  const result = trend(rows([10, 8, 6]));
  assert.equal(result.status, 'decreasing');
  approximate(result.slopeCm2PerDay, -2 / 7);
  approximate(result.fittedChangePercent, -40);
  approximate(result.observedChangePercent, -40);
  assert.equal(result.experimental, true);
  assert.match(result.message, /não determina evolução clínica nem confirma cicatrização/);
  assert.equal('futureArea' in result, false);
});

test('reports stable only inside the experimental sensitivity band with little noise', () => {
  for (const areas of [[10, 10, 10], [10, 10.1, 9.9], [10, 9.5, 9]]) {
    const result = trend(rows(areas));
    assert.equal(result.status, 'stable');
    assert.ok(result.maxResidualRatio <= 0.25);
  }
  assert.equal(trend(rows([10, 8.9, 7.8])).status, 'decreasing');
});

test('abstains when omission of a date reverses or changes the interpretation', () => {
  const result = trend(rows([10, 9, 10]));
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'sensitive_trend');
  assert.ok(result.slopeSensitivityRange.min < 0);
  assert.ok(result.slopeSensitivityRange.max > 0);
  assert.equal(result.slopeCm2PerDay, 0);
});

test('retains a robust slope with a severe outlier but abstains instead of hiding the discrepancy', () => {
  const result = trend(rows([10, 9, 90, 7, 6]));
  approximate(result.slopeCm2PerDay, -1 / 7);
  approximate(result.fittedStartCm2, 10);
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'inconsistent_measurements');
  assert.ok(result.maxResidualRatio > 0.25);
});

test('combines equal dates using one median and does not pretend repeats are independent dates', () => {
  const repeated = [
    { date: '2024-01-01', area: 12 }, { date: '2024-01-01', area: 8 },
    { date: '2024-01-01', area: 10 }, { date: '2024-01-08', area: 8 },
    { date: '2024-01-15', area: 6 },
  ];
  const result = trend(repeated);
  assert.equal(result.status, 'decreasing');
  assert.equal(result.count, 3);
  assert.equal(result.measurementCount, 5);
  assert.equal(result.duplicateCount, 2);
  approximate(result.firstAreaCm2, 10);
  approximate(result.duplicateSpreadRatio, 0.2);
  assert.equal(trend(repeated.slice(0, 3)).status, 'insufficient');
});

test('abstains if repeated annotations of the same day substantially disagree', () => {
  const result = trend([...rows([10, 10, 10]), { date: '2024-01-01', area: 20 }]);
  assert.equal(result.count, 3);
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'inconsistent_measurements');
  assert.ok(result.duplicateSpreadRatio > 0.25);
});

test('treats dates deterministically in UTC across leap days and month boundaries', () => {
  const result = trend([
    { date: '2024-03-01', area: 14 }, { date: '2024-02-28', area: 10 },
    { date: '2024-02-29', area: 12 },
  ]);
  assert.equal(result.status, 'increasing');
  assert.equal(result.spanDays, 2);
  assert.equal(result.startDate, '2024-02-28');
  assert.equal(result.endDate, '2024-03-01');
  approximate(result.slopeCm2PerDay, 2);
});

test('does not mutate input and is invariant to input order', () => {
  const source = [...rows([10, 8, 6]), { date: '2024-01-08', area: 8.1 }];
  const before = structuredClone(source);
  const result = trend(source);
  assert.deepEqual(trend([...source].reverse()), result);
  assert.deepEqual(source, before);
  assert.deepEqual(trend(source), result);
});

test('handles zero apparent area numerically without inferring closure and without invalid percentages', () => {
  const zero = trend(rows([0, 0, 0]));
  assert.equal(zero.status, 'stable');
  assert.equal(zero.fittedChangePercent, null);
  assert.equal(zero.observedChangePercent, null);
  assert.equal(zero.slopeCm2PerDay, 0);
  const fromZero = trend(rows([0, 1, 2]));
  assert.equal(fromZero.status, 'increasing');
  assert.equal(fromZero.fittedChangePercent, null);
  assert.equal(fromZero.observedChangePercent, null);
});

test('keeps all numeric outputs JSON-safe even with extreme finite input', () => {
  const result = trend(rows([1e-320, 1, 2]));
  assert.equal(result.observedChangePercent, null);
  assert.equal(result.fittedChangePercent, null);
  const visit = (value) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(result);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('rejects invalid calendar dates and ambiguous date formats, even in missing-area rows', () => {
  for (const date of ['2023-02-29', '2024-02-30', '2024-13-01', '01/02/2024', '2024-1-01', '2024-01-01T00:00:00Z', '', null]) {
    assert.throws(() => trend([{ date, area: null }]), /data/);
  }
});

test('rejects invalid row shape, invalid areas and unbounded local workloads', () => {
  for (const area of [-1, NaN, Infinity, -Infinity, '2', true, {}, 1e13]) {
    assert.throws(() => trend([{ date: '2024-01-01', area }]), /áreas/);
  }
  for (const input of [null, {}, 'x', [null], [[]], [0]]) assert.throws(() => trend(input), /lista|medição/);
  assert.throws(() => trend(Array.from({ length: 501 }, () => ({ date: '2024-01-01', area: 1 }))), /500/);
  assert.throws(() => trend(rows(Array(121).fill(1))), /120 datas/);
});

test('a 2 cm marker and 1 cm ruler give the same area on the same photograph', () => {
  approximate(estimateArea(square,[point(0,0),point(20,0)],100,100,2),4);
  approximate(estimateArea(square,[point(0,0),point(10,0)],100,100,1),4);
  assert.throws(() => estimateArea(square,ruler,100,100,3));
});
