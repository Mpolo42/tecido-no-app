import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewedFrame } from '../src/lib/reviewedFrame.js';
import { compareRelative } from '../src/lib/relativeSeries.js';

// All synthetic. The image is already resized by the time staff geometry
// reaches the visual comparison code. Each axis has its own rounding.
const original = { width: 1600, height: 1200 };
function rectangle(x,y,w,h) {
  return [{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
}
function review(half = 50) {
  return {
    ...original, points: rectangle(800-2*half,600-2*half,4*half,4*half),
    scale: [], reference:null, visit:'V0001', assisted:false,
  };
}

function image({half = 50, ambient = 0, fg = [135,42,55], texture = true, marker = false} = {}) {
  const width = 800, height = 600;
  const data = new Uint8ClampedArray(width*height*4);
  const paint = (x,y,color) => data.set([...color,255],(y*width+x)*4);
  const base = [201,146,115].map(c => c + ambient);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = base[0]; data[i+1] = base[1]; data[i+2] = base[2]; data[i+3] = 255;
  }
  let seed = 123;
  const random = () => (seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) / 2**32;
  if (texture) for (let i = 0; i < 180; i++) {
    const t = random() * 2 * Math.PI, r = 150 + 92 * random();
    const x = Math.round(400 + r * Math.cos(t)), y = Math.round(300 + r * Math.sin(t));
    const size = 4 + 7 * random();
    const color = random() < 0.5 ? [149,96,71] : [233,173,137];
    for (let v = -10; v <= 10; v++) for (let u = -10; u <= 10; u++) {
      if (u*u + v*v < size*size) paint(x+u,y+v,color);
    }
  }
  for (let y = 300-half; y < 300+half; y++) for (let x = 400-half; x < 400+half; x++) paint(x,y,fg);
  if (marker) for (let y = 244; y < 356; y++) for (let x = 114; x < 226; x++) {
    const d = Math.max(Math.abs(x + 0.5 - 170),Math.abs(y + 0.5 - 300));
    const c = d <= 12 || (d > 28 && d <= 40) ? 0 : 255;
    paint(x,y,[c,c,c]);
  }
  return { data, width, height };
}

function series(options) {
  return options.map((opts,i) => {
    const frame = image(opts);
    const result = reviewedFrame(frame, original, opts.review ?? review(opts.half));
    assert.equal(result.mode, 'visual', result.issue);
    return {...frame, ...result, date:'2026-05-0'+(i+1)};
  });
}

test('keeps the saved polygon, rescales to frame pixels, without physical output or review metadata', () => {
  const frame = image({texture:false});
  const saved = review();
  const snapshot = structuredClone(saved);
  const pixels = frame.data.slice();
  const result = reviewedFrame(frame, original, saved);
  assert.equal(result.mode, 'visual');
  assert.equal(result.scale, null);
  assert.equal(result.area, undefined);
  assert.equal(result.contour.areaPx, 10000);
  assert.deepEqual(result.contour.center,{ x:400, y:300 });
  assert.deepEqual(result.points,rectangle(350,250,100,100));
  assert.ok(result.contour.elongation < 1e-10);
  assert.equal(result.contour.surround.length,4);
  assert.equal(result.contour.contrast.length,3);
  assert.ok(result.contour.contrast[0] > 20);
  assert.ok(!JSON.stringify(result).includes('V0001'));
  assert.deepEqual(saved,snapshot);
  assert.deepEqual(frame.data,pixels);
});

test('uneven vertex spacing, reverse winding, closed geometry and assisted flag leave moments unchanged', () => {
  const frame = image();
  const saved = review();
  const expected = reviewedFrame(frame, original, saved);
  const points = [...saved.points];
  points.splice(1,0,{x:701,y:500},{x:716,y:500},{x:792,y:500});
  points.push(points[0]);
  const result = reviewedFrame(frame, original, {...saved,points:points.reverse(),assisted:true});
  for (const key of ['center','areaPx','elongation','surround','contrast']) assert.deepEqual(result.contour[key],expected.contour[key]);
  assert.equal(result.points.length,7);
});

test('registration uses three reviewed contours and real peripheral texture, not a segmentation guess', () => {
  const values = series([{half:62},{half:50},{half:38}]);
  const result = compareRelative(values);
  assert.equal(result.status,'decreasing');
  assert.equal(result.mode,'visual');
  assert.equal(result.samples[0].area,undefined);
  assert.ok(Math.abs(result.samples[2].relative - (38/62)**2) < 0.01);
  assert.equal(compareRelative(series([{texture:false},{texture:false},{texture:false}])).issue, 'alignment');
});

test('quantitative metadata only masks background, never sets a physical area in visual mode', () => {
  const scaled = { ...review(), reference:2, scale:[{x:260,y:520},{x:420,y:520}] };
  const [paper, ruler, unmarked] = series([{marker:true,review:scaled},{review:scaled},{}]);
  for (const f of [paper,ruler]) {
    assert.equal(f.mode,'visual');
    assert.ok(Math.abs(f.scale.pixelsPerCm-40) < 1);
    assert.equal(f.area,undefined);
    assert.equal(f.contour.areaPx,10000);
  }
  assert.equal(unmarked.scale,null);
  assert.equal(compareRelative([paper,ruler,unmarked]).status,'stable');
  assert.equal(reviewedFrame(image({marker:true}),original,{...scaled,reference:1}).issue,'disagreement');
  assert.equal(reviewedFrame(image(),original,{...scaled,scale:[{x:790,y:600},{x:900,y:600}]}).issue,'alignment');
});

test('lighting, repeated color and shape attributes are passed to the same comparison gates', () => {
  const values = series([{}, {fg:[60,105,149]}, {review:{...review(),points:rectangle(650,550,300,100)}}]);
  const result = compareRelative(values);
  assert.equal(result.details?.colorChanged,true);
  assert.equal(result.details?.shapeChanged,true);
  const shifted = series([{},{ambient:-50},{}]);
  assert.equal(compareRelative(shifted).issue,'lighting');
  const invalid = image(); invalid.data.fill(0);
  for (const frame of [invalid,image({fg:[255,255,255]}),image({ambient:-240})]) {
    assert.equal(reviewedFrame(frame,original,review()).issue,'lighting');
  }
});

test('fails closed for absent or incompatible original dimensions, geometry, mask, or scale', () => {
  const frame = image();
  for (const bad of [null,{}, {...frame,data:null}, {...frame,width:1600}, {...frame,height:1}]) {
    assert.equal(reviewedFrame(bad,original,review()).issue,'resolution');
  }
  for (const bad of [null,{}, {...review(),height:1300}, {...review(),points:[]}, {...review(),points:rectangle(100,100,80,80)},
    {...review(),points:rectangle(0,0,1600,1200)}, review(2), {...review(),reference:1}, {...review(),visit:'personal data'}]) {
    assert.equal(reviewedFrame(frame,original,bad).issue,'alignment');
  }
  assert.equal(reviewedFrame(frame,{width:1600,height:1300},{...review(),height:1300}).issue,'alignment');
  assert.equal(reviewedFrame(frame,undefined,review()).issue,'alignment');
});
