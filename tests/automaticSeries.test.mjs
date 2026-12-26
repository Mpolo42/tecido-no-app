import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSeries, latestSeries, analyzeFrame } from '../src/lib/automaticSeries.js';

const make = (id, day = id) => ({ id, captured_on: day ? '2026-05-0' + day : null, area_cm2: null });
const photos = [make(3), make(2), make(1)];
const measure = values => async photo => ({area: values[photo.id - 1], fingerprint: String(photo.id), thumbnail: 'local-' + photo.id});
test('only the newest photo per confirmed capture day counts, no fabricated dates', async () => {
  const rows = [make(7,null),make(6,4),make(4),...photos];
  assert.deepEqual(latestSeries(rows).map(p=>p.id),[2,3,6]);
  assert.equal(rows.length,6);
  const insufficient = await compareSeries([make(5,null),make(6,2),make(2),make(1)],()=>assert.fail('download before third day'));
  assert.deepEqual(insufficient,{status:'insufficient',count:2});
});
for (const [areas, expected] of [[[6,4,2],'decreasing'],[[3,5,7],'increasing'],[[3,3.01,3.02],'stable'],[[4,2,5],'uncertain']]) {
  test('three unmeasured photos produce ' + expected + ' without mutating manual data', async () => {
    const result = await compareSeries(photos,measure(areas));
    assert.equal(result.status,expected);
    assert.deepEqual(result.samples.map(row=>row.area),areas);
    assert.ok(photos.every(photo=>photo.area_cm2===null));
  });
}
test('cannot fall back to old results when the newest frame lacks scale',async () => {
  let views = 0;
  const result = await compareSeries([make(4),...photos],async photo => {
    views++; assert.equal(photo.id,4); return {issue:'scale'};
  });
  assert.equal(views,1); assert.equal(result.issue,'scale'); assert.equal(result.status,'uncertain');
  assert.equal(result.samples,undefined);
});
test('identical pixels across dates invalidate the series',async () => {
  assert.equal((await compareSeries(photos,async () => ({area:4,fingerprint:'same'}))).issue,'duplicate');
  assert.equal((await compareSeries([make(1,3),make(1,2),make(1)],measure([4]))).issue,'duplicate');
});
test('manual disagreement suppresses unreliable result',async () => {
  const result = await compareSeries([{...make(3),area_cm2:0.7},make(2),make(1)],measure([6,4,2]));
  assert.equal(result.issue,'disagreement');
});
test('revocation, unreadable photo or cancellation cannot leave a partial result',async () => {
  await assert.rejects(compareSeries(photos,async () => { throw new Error('revoked'); }), /revoked/);
  const controller = new AbortController();
  let n=0;
  await assert.rejects(compareSeries(photos,async () => { n++; controller.abort(); return {area:3}; },controller.signal),{name:'AbortError'});
  assert.equal(n,1);
});
test('no scale or unsuitable dimensions means no numeric area', () => {
  assert.deepEqual(analyzeFrame({width:80,height:80}),{issue:'resolution'});
  assert.deepEqual(analyzeFrame({width:200,height:200,data:new Uint8ClampedArray(200*200*4)}),{issue:'scale'});
});
