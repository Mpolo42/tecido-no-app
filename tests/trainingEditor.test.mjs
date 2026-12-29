import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closestVertex, clampPoint, draftIssue, insertAtEdge, localPoint, VERTEX_LIMIT } from '../src/lib/trainingEditor.js';

const square = [{x:20,y:10},{x:80,y:10},{x:80,y:50},{x:20,y:50}];

test('zoom and pan retain original pixel coordinates and clamp drags at the image edge', () => {
  const event = { clientX: 80, clientY: 75 };
  const normal = { left: 60, top: 55, width: 100, height: 50 };
  const enlarged = { left: -40, top: -45, width: 600, height: 300 };
  for (const box of [normal, enlarged]) {
    assert.deepEqual(localPoint(event, box, 1000, 500), { x: 200, y: 200 });
  }
  assert.deepEqual(localPoint({clientX:-60,clientY:400}, enlarged, 1000, 500), {x:0,y:500});
  assert.deepEqual(clampPoint(120,-30,100,500), {x:100,y:0});
  assert.equal(localPoint(event,{...normal, height:0},100,200), null);
  assert.equal(localPoint({clientX:Infinity,clientY:0},normal,100,200), null);
});

test('correction inserts into the nearest edge including the closing segment', () => {
  const original = structuredClone(square);
  const candidates = [{x:45,y:8},{x:84,y:24},{x:50,y:49},{x:22,y:30}];
  candidates.forEach((point, i) => {
    const index = insertAtEdge(square, point);
    assert.equal(index, i+1);
    assert.equal(draftIssue([...square.slice(0,index), point, ...square.slice(index)],100,60), '');
  });
  assert.deepEqual(square, original);
  assert.equal(insertAtEdge(square.slice(0,2), candidates[0]), 2);
  assert.equal(insertAtEdge([], candidates[0]), 0);
});

test('nearest vertex wins within touch radius, with no default vertex outside', () => {
  const target = { x: 23, y:14 };
  assert.equal(closestVertex(square,target,5),0);
  assert.equal(closestVertex(square,target,4),-1);
  assert.equal(closestVertex([...square,{x:22,y:14}],target,5),4);
  assert.equal(closestVertex([],target,10),-1);
});

test('suggestions require simple bounded polygons with at most 256 vertices', () => {
  assert.equal(VERTEX_LIMIT,256);
  for (const invalid of [null, [], square.slice(0,2), [...square,square[1]],
    [square[0],square[2],square[1],square[3]], [{x:-1,y:10},...square.slice(1)],
    [...square,{x:NaN,y:5}]]) {
    assert.ok(draftIssue(invalid,100,60));
  }
  const regular = n => Array.from({length:n},(_,i) => ({
    x:50+20*Math.cos(i*2*Math.PI/n), y:30+20*Math.sin(i*2*Math.PI/n),
  }));
  assert.equal(draftIssue(regular(256),100,60),'');
  assert.match(draftIssue(regular(257),100,60),/256/);
});
