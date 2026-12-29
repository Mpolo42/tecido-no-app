import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposeContour } from '../src/lib/segmentModel.js';
import { inspectFrame, retakeStats } from '../src/lib/captureCheck.js';
import { polygonAreaPx } from '../src/lib/woundTrend.js';

function scene(centres=[200], background=[201,146,115,255]) {
  const width=400, height=320;
  const data=new Uint8ClampedArray(width*height*4);
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const inside=centres.some(cx => ((x-cx)/50)**2+((y-160)/35)**2 <= 1);
    data.set(inside?[146,39,51,255]:background,4*(y*width+x));
  }
  return {width,height,data};
}

test('retake counter ignores unavailable checks and counts recovery only after an unsuccessful image', () => {
  let counters;
  for (const automatic of [true,true,false,false,undefined,true,true]) {
    const result=automatic===undefined ? {issue:'unavailable'} : {automatic};
    counters=retakeStats(counters,result);
  }
  assert.deepEqual(counters,{total:2,usable:1,failed:false});
});

test('the exported model draws a deterministic, valid draft, without physical units', () => {
  const frame=scene();
  const original=frame.data.slice();
  const result=proposeContour(frame);
  assert.deepEqual(Object.keys(result), ['points']);
  assert.ok(result.points.length<=64);
  assert.ok(polygonAreaPx(result.points,frame.width,frame.height)>0);
  assert.deepEqual(proposeContour(frame),result);
  assert.deepEqual(proposeContour(frame,{x:200,y:160}),result);
  assert.deepEqual(frame.data,original);
});

test('no choice between competing regions until staff indicates one of them', () => {
  const frame=scene([136,264]);
  assert.deepEqual(proposeContour(frame),{issue:'multiple'});
  for (const x of [136,264]) {
    const {points}=proposeContour(frame,{x,y:160});
    assert.ok(points.every(point => Math.abs(point.x-x)<65));
  }
  for (const x of [10,400,-1,NaN,Infinity]) {
    assert.deepEqual(proposeContour(frame,{x,y:160}),{issue:'seed'});
  }
});

test('invalid dimensions, truncated data, transparency and uniform fields never produce geometry', () => {
  const frame=scene();
  for (const invalid of [null,{}, {...frame,width:401}, {...frame,width:801},
    {...frame,height:159}, {...frame,data:frame.data.subarray(4)}, {...frame,data:[]}]) {
    assert.deepEqual(proposeContour(invalid),{issue:'resolution'});
    assert.equal(inspectFrame(invalid).automatic,false);
  }
  frame.data[3]=0;
  assert.deepEqual(proposeContour(frame),{issue:'contrast'});
  assert.deepEqual(proposeContour(scene([])),{issue:'contrast'});
});

test('preflight provides guidance without coordinates, measurements, scores or pixels', () => {
  assert.deepEqual(inspectFrame(scene()),{marker:false,automatic:true,issue:null,lighting:null});
  assert.deepEqual(inspectFrame(scene([136,264])),{marker:false,automatic:false,issue:'multiple',lighting:null});
  for (const [shade,lighting] of [[0,'dark'],[255,'bright']]) {
    assert.deepEqual(inspectFrame(scene([],[shade,shade,shade,255])),
      {marker:false,automatic:false,issue:'contrast',lighting});
  }
});
