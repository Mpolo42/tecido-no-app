import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraConstraints, cameraError, cameraHint, capturePhoto, releaseCamera } from '../src/lib/guidedCamera.js';
import { MAX_PHOTO_BYTES } from '../supabase/functions/_shared/validation.js';

test('camera requests only video, preferring the rear camera without forcing unsupported lenses', () => {
  for (const facing of [undefined, 'environment', 'user', 'other']) {
    const constraints = cameraConstraints(facing);
    assert.equal(constraints.audio, false);
    assert.deepEqual(constraints.video.facingMode, { ideal: facing === 'user' ? 'user' : 'environment' });
    assert.ok(!Object.hasOwn(constraints.video, 'deviceId'));
  }
});

test('all tracks are stopped on release and a late device grant cannot clear another live preview', () => {
  const stopped = [];
  const stream = { getTracks: () => [0, 1].map(id => ({ stop() { stopped.push(id); } })) };
  const player = { srcObject: stream };
  releaseCamera(player, stream);
  assert.deepEqual(stopped, [0, 1]);
  assert.equal(player.srcObject, null);
  const replacement = {};
  player.srcObject = replacement;
  releaseCamera(player, undefined);
  releaseCamera(player, stream);
  assert.deepEqual(stopped, [0, 1, 0, 1]);
  assert.equal(player.srcObject, replacement);
});

test('device failures are actionable and do not expose raw errors or device identifiers', () => {
  for (const [name, message] of [
    ['SecurityError', /bloqueado/], ['NotAllowedError', /permissão/],
    ['NotFoundError', /disponível/], ['OverconstrainedError', /disponível/],
    ['AbortError', /ocupada/], ['NotReadableError', /ocupada/], ['UnexpectedError', /tente novamente/i],
  ]) {
    const result = cameraError({ name, message: 'secret-device-id' });
    assert.match(result, message);
    assert.ok(!result.includes('secret-device-id'));
  }
  assert.match(cameraError(), /não foi possível/i);
});

test('framing feedback distinguishes darkness, glare, low detail and edges without diagnosing', () => {
  const frame = (fn) => {
    const data = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < 256; i++) data.set([fn(i), fn(i), fn(i), 255], i * 4);
    return { data, width: 16, height: 16 };
  };
  assert.match(cameraHint(frame(() => 10)), /pouca luz/i);
  assert.match(cameraHint(frame(() => 251)), /claridade/i);
  assert.match(cameraHint(frame(() => 136)), /firme/i);
  assert.match(cameraHint(frame(i => i % 16 < 8 ? 54 : 184)), /centro/i);
});

// Test doubles capture only the raw video drawing call. No real camera or files.
function canvasFixture(t, encode) {
  const previous = globalThis.document;
  const draws = [], qualities = [];
  const canvas = {
    getContext(kind) {
      assert.equal(kind, '2d');
      return { drawImage: (...args) => draws.push(args) };
    },
    toBlob(callback, mime, quality) {
      assert.equal(mime, 'image/jpeg');
      qualities.push(quality);
      callback(encode(qualities.length));
    },
  };
  globalThis.document = { createElement(tag) { assert.equal(tag, 'canvas'); return canvas; } };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return { canvas, draws, qualities };
}
const live = { videoWidth: 4000, videoHeight: 3000, readyState: 3 };
const jpeg = new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' });

test('capture uses only the live video, keeps proportions, creates a generic JPEG and wipes the canvas', async t => {
  const { draws, canvas, qualities } = canvasFixture(t, () => jpeg);
  const file = await capturePhoto(live, new AbortController().signal);
  assert.equal(draws.length, 1);
  assert.equal(draws[0][0], live);
  assert.deepEqual(draws[0].slice(1), [0, 0, 2048, 1536]);
  assert.deepEqual(qualities, [0.92]);
  assert.equal(file.name, 'foto-acompanhamento.jpg');
  assert.equal(file.type, 'image/jpeg');
  assert.equal(file.size, jpeg.size);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('a portrait frame is not enlarged and encoding retries stay below the file limit', async t => {
  const { draws, qualities, canvas } = canvasFixture(t, n => n === 1 ? { type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 } : jpeg);
  const file = await capturePhoto({ videoWidth: 480, videoHeight: 640, readyState: 2 }, new AbortController().signal);
  assert.deepEqual(draws[0].slice(1), [0, 0, 480, 640]);
  assert.deepEqual(qualities, [0.92, 0.83]);
  assert.equal(file.size, jpeg.size);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('invalid encodings never produce an uploadable file and the capture canvas is cleared', async t => {
  const { canvas, qualities } = canvasFixture(t, n => [null, { type: 'image/png', size: 90 }, {type: 'image/jpeg', size: 0}][n - 1]);
  await assert.rejects(capturePhoto(live, new AbortController().signal), /3 MB/);
  assert.deepEqual(qualities, [0.92, 0.83, 0.73]);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('cancellation before or during encoding leaves no new file or retained canvas', async t => {
  const controller = new AbortController();
  const { draws, canvas } = canvasFixture(t, () => { controller.abort(); return jpeg; });
  await assert.rejects(capturePhoto(live, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(capturePhoto({ ...live, readyState: 1 }, controller.signal), /Aguarde/);
  await assert.rejects(capturePhoto({ ...live, videoWidth: 0 }, controller.signal), /Aguarde/);
  assert.equal(draws.length, 0);
  await assert.rejects(capturePhoto(live, controller.signal), { name: 'AbortError' });
  assert.equal(draws.length, 1);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('hosting policy permits camera only on the site and keeps audio and location blocked', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  const policy = config.headers.find(entry => entry.source === '/(.*)').headers
    .find(header => header.key === 'Permissions-Policy').value.split(/,\s*/);
  assert.ok(policy.includes('camera=(self)'));
  assert.ok(policy.includes('microphone=()'));
  assert.ok(policy.includes('geolocation=()'));
});
