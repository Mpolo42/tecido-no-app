import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSeries, analyzeFrame } from '../src/lib/automaticSeries.js';
import { compareRelative } from '../src/lib/relativeSeries.js';
import { alignFrames } from '../src/lib/visualAlignment.js';

// Images are generated from an artificial texture, not patient photographs.
// All offsets are in the reference frame except the final translation.
function synthetic({
  seed = 7, width = 640, height = 480, dx = 0, dy = 0, angle = 0, zoom = 1,
  rx = 66, ry = 48, dots = 160, stretch = 1, light = 0, marker = false,
  oneSide = false, periodic = false, shift = 0,
} = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  const ratio = height / 480;
  const scale = zoom * ratio;
  const random = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 2 ** 32;
  const transform = (x, y) => ({
    x: width / 2 + dx + scale * (Math.cos(angle) * x * stretch - Math.sin(angle) * y),
    y: height / 2 + dy + scale * (Math.sin(angle) * x * stretch + Math.cos(angle) * y),
  });
  function paint(x,y,color) {
    const i = (y * width + x) * 4;
    for (let j = 0; j < 3; j++) data[i + j] = color[j] + light;
    data[i + 3] = 255;
  }
  const ellipse = (cx,cy,a,b,color) => {
    const { x, y } = transform(cx,cy);
    const radius = Math.ceil(Math.max(a,b) * scale * Math.max(1,stretch)) + 1;
    for (let v = Math.max(0,Math.floor(y - radius)); v < Math.min(y + radius,height); v++) {
      for (let u = Math.max(0,Math.floor(x - radius)); u < Math.min(x + radius,width); u++) {
        const px = u + 0.5 - x, py = v + 0.5 - y;
        const horizontal = (Math.cos(angle) * px + Math.sin(angle) * py) / (scale * a * stretch);
        const vertical = (-Math.sin(angle) * px + Math.cos(angle) * py) / (scale * b);
        if (horizontal ** 2 + vertical ** 2 <= 1) paint(u,v,color);
      }
    }
  };
  const base = [201,146,115];
  for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) paint(u,v,base);
  if (periodic) {
    for (let cy = -200; cy <= 200; cy += 20) for (let cx = -200; cx <= 200; cx += 20) {
      ellipse(cx,cy,4,4,[144,99,71]);
    }
  } else for (let i = 0; i < dots; i++) {
    const theta = random() * Math.PI * (oneSide ? 1 : 2);
    const r = 115 + 77 * random();
    ellipse(r * Math.cos(theta),r * Math.sin(theta),3 + random() * 5,3 + random() * 5,
      random() < 0.5 ? [149,96,71] : [233,173,137]);
  }
  ellipse(shift,0,rx,ry,[146,39,51]);
  const points = Array.from({length:48},(_,i) => {
    const t = i * Math.PI / 24;
    return transform(shift + rx * Math.cos(t),ry * Math.sin(t));
  });
  const contour = { points, center:transform(shift,0), areaPx:Math.PI * rx * ry * scale ** 2 * stretch };
  const mark = marker ? {center:{x:120,y:240},sizePx:70,pixelsPerCm:35} : null;
  if (marker) {
    for (let y = 191; y < 289; y++) for (let x = 71; x < 169; x++) {
      const d = Math.max(Math.abs(x - 120), Math.abs(y - 240));
      const c = (d <= 35 && d > 24) || d <= 10 ? 0 : 255;
      paint(x,y,[c,c,c]);
    }
  }
  return { data, width, height, contour, scale:mark };
}

const reference = synthetic();
test('lesion shrinkage does not affect estimated scale, despite a brightness change', () => {
  const current = synthetic({rx:37,ry:25,light:12});
  const snapshot = current.data.slice();
  const tr = alignFrames(reference,current);
  assert.ok(tr);
  assert.ok(Math.abs(tr.scale - 1) < 0.01);
  assert.ok(Math.abs(tr.rotation) < 0.01);
  assert.deepEqual(tr,alignFrames(reference,current));
  assert.deepEqual(current.data,snapshot);
});
test('alignment compensates scale, rotation and translation using peripheral texture', () => {
  for (const [zoom,angle,dx,dy] of [[1.10,0.06,12,-8],[0.92,-0.06,-13,10],[1,0.13,5,5]]) {
    const current = synthetic({ zoom, angle, dx, dy });
    const tr = alignFrames(reference,current);
    assert.ok(tr,'no fit for zoom ' + zoom);
    assert.ok(Math.abs(tr.scale - zoom) < 0.02);
    assert.ok(Math.abs(tr.rotation - angle) < 0.015);
    const x = tr.dx + tr.scale * (Math.cos(tr.rotation)*320 - Math.sin(tr.rotation)*240);
    const y = tr.dy + tr.scale * (Math.sin(tr.rotation)*320 + Math.cos(tr.rotation)*240);
    assert.ok(Math.hypot(x-320-dx,y-240-dy) < 3);
    assert.ok(Math.abs(current.contour.areaPx / reference.contour.areaPx / tr.scale ** 2 - 1) < 0.05);
  }
});
test('different resolutions produce a pixel-space similarity, not a physical unit', () => {
  const result = alignFrames(reference,synthetic({width:480,height:360}));
  assert.ok(result);
  assert.ok(Math.abs(result.scale - 0.75) < 0.012);
});
test('marker is masked and cannot provide texture evidence', () => {
  const result = alignFrames(reference,synthetic({marker:true}));
  assert.ok(result);
  assert.ok(Math.abs(result.scale - 1) < 0.01);
  const blank = synthetic({marker:true,dots:0});
  assert.equal(alignFrames(blank,blank),null);
});
test('insufficient, repeated or one-sided texture cannot validate an alignment', () => {
  for (const options of [{dots:0},{dots:3},{oneSide:true},{periodic:true}]) {
    const image = synthetic(options);
    assert.equal(alignFrames(image,image),null,JSON.stringify(options));
  }
});
test('unrelated, distorted, shifted and extreme camera views are rejected', () => {
  for (const options of [{seed:1313},{stretch:1.15},{zoom:1.38},{angle:0.37},{dx:75},{shift:34}]) {
    assert.equal(alignFrames(reference,synthetic(options)),null,JSON.stringify(options));
  }
});
test('malformed frames are rejected, including invalid masks and transparency', () => {
  const transparent = synthetic(); transparent.data.fill(0);
  for (const frame of [null,{},transparent,{...reference,data:null},{...reference,width:801},
    {...reference,scale:{sizePx:NaN}},{...reference,contour:{center:{x:0,y:1},points:[]}},
    {...reference,contour:{...reference.contour,points:[{x:1,y:1},null,{}]}}]) {
    assert.equal(alignFrames(frame,reference),null);
    assert.equal(alignFrames(reference,frame),null);
  }
});

function series(options) {
  const photos = options.map((_, id) => ({id, captured_on:'2026-01-0' + (id + 1), area_cm2:null}));
  return compareSeries(photos, ({id}) => {
    const { data, width, height } = synthetic(options[id]);
    const image = {data, width, height};
    return {...image, ...analyzeFrame(image), thumbnail:'thumb' + id, fingerprint:String(id)};
  });
}

const shrinking = [{}, {rx:56,ry:40,zoom:1.04,angle:0.03}, {rx:43,ry:32,zoom:1.09,angle:0.07}];
test('the full markerless pipeline distinguishes growth and reduction despite zoom', async () => {
  for (const [inputs, expected] of [[shrinking,'decreasing'], [[...shrinking].reverse(),'increasing']]) {
    const result = await series(inputs);
    assert.equal(result.mode,'visual');
    assert.equal(result.status,expected);
    assert.equal(result.samples.length,3);
    assert.ok(!Object.keys(result).some(key => /Cm2|Percent/.test(key)));
    for (const sample of result.samples) assert.deepEqual(Object.keys(sample).sort(),['date','relative','thumbnail']);
  }
});

test('a change of distance alone is not reported as growth', async () => {
  const result = await series([{}, {zoom:1.05}, {zoom:1.10}]);
  assert.equal(result.mode,'visual');
  assert.equal(result.status,'stable');
});

test('mixed photos compare visually without inventing a physical scale', async () => {
  const result = await series([{marker:true}, ...shrinking.slice(1)]);
  assert.equal(result.mode,'visual');
  assert.equal(result.status,'decreasing');
  assert.ok(result.samples.every(sample => !('area' in sample)));
  const calibrated = await series([{marker:true},{marker:true,rx:55,ry:40},{marker:true,rx:43,ry:32}]);
  assert.equal(calibrated.mode,'metric');
  assert.equal(calibrated.status,'decreasing');
  assert.ok(calibrated.samples.every(sample => sample.area > 0));
  assert.ok(calibrated.observedChangePercent < 0);
});

test('strong lighting shifts and missing peripheral detail suppress the visual trend', async () => {
  for (const [last,issue] of [[{dots:0},'alignment'],[{light:45},'lighting'],[{light:-55},'scale']]) {
    const result = await series([{},shrinking[1],last]);
    assert.equal(result.status,'uncertain');
    assert.equal(result.issue,issue);
    assert.equal(result.samples,undefined);
  }
});

test('relative trends reject conflicting transforms, conflicting measurements and marginal changes', () => {
  const frames = [100,80,60].map((areaPx,i) => ({
    data:reference.data, width:640, height:480, date:'2026-02-0' + (i+1), contour:{areaPx},
  }));
  const identity = () => ({scale:1,rotation:0,dx:0,dy:0});
  for (const invalid of [{scale:1.08},{rotation:0.08},{dx:20}]) {
    const result = compareRelative(frames, (a,b) => a === frames[1] && b === frames[2] ? {...identity(),...invalid} : identity());
    assert.equal(result.issue,'alignment');
  }
  const markers = frames.map((f,i) => ({...f,scale:i === 1 ? null : {pixelsPerCm:i ? 50 : 40}}));
  assert.equal(compareRelative(markers, identity).issue,'alignment');
  assert.equal(compareRelative(frames.map(f => ({...f,manual:5})), identity).issue,'disagreement');
  const marginal = compareRelative(frames.map((f,i) => ({...f,contour:{areaPx:100 - i*8}})), identity);
  assert.equal(marginal.status,'uncertain');
  assert.ok(marginal.samples.every(sample => sample.relative === null));
});
