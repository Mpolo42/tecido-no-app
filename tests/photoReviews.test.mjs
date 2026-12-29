import assert from 'node:assert/strict';
import test from 'node:test';
import { comparisonMode, groupByVisit, requestReview, reviewIndex, saveReview } from '../src/lib/photoReviews.js';

const review = {
  width: 200, height: 200, points: [{x:10,y:10},{x:30,y:10},{x:30,y:30},{x:10,y:30}],
  scale: [], reference: null, visit: 'V0042', assisted: false,
};
const reviewed = { photo_id: 'a', requested: true, reviewed: true, review };
const pending = { photo_id: 'b', requested: true, reviewed: false, review };

// Match the actual Supabase query chain, including its inclusive page bounds.
function statusClient(pages) {
  const calls = [];
  const client = {
    rpc(name, args) {
      const call = { name, args };
      return {
        order(column) { call.column = column; return this; },
        range(from, to) { call.range = [from, to]; return this; },
        async abortSignal(signal) {
          const page = pages[calls.length];
          calls.push({ ...call, signal });
          signal.throwIfAborted();
          assert.ok(page, 'unexpected extra page');
          return page;
        },
      };
    },
  };
  return { client, calls };
}

test('patient status contains no visit or contour even if the server includes staff data', async () => {
  for (const staff of [false, undefined, 'true', 1]) {
    const { client } = statusClient([{data: [reviewed, pending]}]);
    const result = await reviewIndex(client, 42, new AbortController().signal, staff);
    assert.deepEqual([...result], [
      ['a', { requested: true, reviewed: true, review: null }],
      ['b', { requested: true, reviewed: false, review: null }],
    ]);
  }
});

test('staff can reopen a completed contour during a new request but never a pending draft', async () => {
  const invalid = {...reviewed, photo_id: 'c', reviewed: 'false', requested: 1};
  const { client } = statusClient([{data: [reviewed, pending, invalid]}]);
  const result = await reviewIndex(client, 42, new AbortController().signal, true);
  assert.deepEqual(result.get('a'), { requested: true, reviewed: true, review });
  assert.deepEqual(result.get('b'), { requested: true, reviewed: false, review: null });
  assert.deepEqual(result.get('c'), { requested: false, reviewed: false, review: null });
});

const fullPage = Array.from({length: 200}, (_, i) => ({ ...reviewed, photo_id: 'photo-' + i }));
test('status pages retain the patient filter, stable order and signal without overlap', async () => {
  const signal = new AbortController().signal;
  const { client, calls } = statusClient([{data: fullPage}, {data: [pending]}]);
  const result = await reviewIndex(client, 42, signal, false);
  assert.equal(result.size, 201);
  assert.equal(result.get('photo-199').review, null);
  assert.equal(result.get('b').requested, true);
  assert.deepEqual(calls, [[0,199], [200,399]].map(range => ({
    name: 'photo_review_status', args: {p_patient_id: 42}, column: 'photo_id', range, signal,
  })));
  assert.ok(calls.every(call => call.signal === signal));
});

test('empty status is valid, including after a full page', async () => {
  for (const pages of [[{data: []}], [{data: fullPage}, {data: []}]]) {
    const { client, calls } = statusClient(pages);
    const result = await reviewIndex(client, 42, new AbortController().signal, false);
    assert.equal(result.size, pages[0].data.length);
    assert.equal(calls.length, pages.length);
  }
});

test('failed, malformed or duplicate rows invalidate the entire status index', async () => {
  for (const page of [
    {error: new Error('denied'), data: []}, {data: null}, {data: {}}, {data: [null]},
    {data: [{requested: true}]}, {data: [reviewed, reviewed]}, {data: [fullPage[199]]},
  ]) {
    const { client } = statusClient([{data: fullPage}, page]);
    assert.equal(await reviewIndex(client, 42, new AbortController().signal, true), null);
  }
});

test('aborted status queries never resolve with stale reviews', async () => {
  const controller = new AbortController();
  controller.abort();
  const { client } = statusClient([{data: [reviewed]}]);
  await assert.rejects(reviewIndex(client, 42, controller.signal, true), {name: 'AbortError'});
});

test('visit groups preserve view order and distinguish both capture date and visit code', () => {
  const first = {id: 1, captured_on: '2026-01-02', review};
  const otherVisit = {...first, id: 2, review: {...review, visit: 'V0100'}};
  const secondView = {...first, id: 3};
  const otherDate = {...first, id: 4, captured_on: '2026-01-01'};
  const noCode = {...first, id: 5, review: {...review, visit: ''}};
  const noReview = {...first, id: 6, review: null};
  const undated = {id: 7, captured_on: null};
  const rows = Object.freeze([first, otherVisit, secondView, otherDate, noCode, noReview, undated]);
  assert.deepEqual(groupByVisit(rows), [[first, secondView], [otherVisit], [otherDate], [noCode, noReview], [undated]]);
  assert.deepEqual(groupByVisit([]), []);
});

test('request and save use only the target photo and the expected RPC parameters', async () => {
  const calls = [];
  const client = { async rpc(...args) { calls.push(args); return {data: true}; } };
  const date = '2026-01-02';
  const scaled = {...review, scale: [{x:0,y:0},{x:20,y:0}], reference: 2};
  await requestReview(client, 'a');
  await saveReview(client, 'a', {date, area: null, review, thumbnail: 'ignored'});
  await saveReview(client, 'b', {date, area: 4, review: scaled});
  assert.deepEqual(calls, [
    ['request_photo_review', {p_photo_id: 'a'}],
    ['save_photo_review', {p_photo_id: 'a', p_captured_on: date, p_area_cm2: null, p_review: review}],
    ['save_photo_review', {p_photo_id: 'b', p_captured_on: date, p_area_cm2: 4, p_review: scaled}],
  ]);
});

test('writes require explicit success without an RPC error', async () => {
  for (const response of [{data: false}, {data: null}, {data: 1}, {data: 'true'}, {data: true, error: {message:'denied'}}]) {
    const client = { rpc: async () => response };
    await assert.rejects(requestReview(client, 'a'), /Não foi possível solicitar revisão/);
    await assert.rejects(saveReview(client, 'a', {date: '2026-01-02', area: null, review}), /Não foi possível salvar a revisão/);
  }
});

test('visual review requires three saved contours and staff access, and never overrides three measurements', () => {
  const rows = [1,2,3].map(id => ({...reviewed,id,area_cm2:null}));
  assert.equal(comparisonMode(rows,true),'reviewed');
  assert.equal(comparisonMode(rows,false),'pending');
  assert.equal(comparisonMode(rows.slice(0,2),true),'automatic');
  assert.equal(comparisonMode([{}, {}, {}],true),'automatic');
  assert.equal(comparisonMode([rows[0],{},{}],true),'pending');
  assert.equal(comparisonMode(rows.map(x => ({...x,review:null})),true),'pending');
  assert.equal(comparisonMode(rows.map(x => ({...x,area_cm2:1})),false),'measured');
});
