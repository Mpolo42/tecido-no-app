import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDataset, predictDraft, runBatch } from '../src/lib/trainingBatch.js';
import { polygonAreaPx } from '../src/lib/woundTrend.js';

const rectangle=(x=80,y=70,w=72,h=52)=>[
  {x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h},
];
function row(n, split) {
  const tag=String(n).padStart(4,'0');
  return {
    id:'I'+tag,path:'I'+tag+'.jpg',sha256:String(n).padStart(64,'0'),
    width:240,height:200,reviewers:['R01','R02'],
    annotation:{points:rectangle(),patient:'P'+tag,lesion:'L'+tag,visit:'V'+tag,
      date:'2025-01-01',split,grade:null},
    first:rectangle(),second:rectangle(),suggestion:rectangle(),
  };
}
const dataset=()=>[row(1,'treino'),row(2,'validacao'),row(3,'teste')];
function photo(row,uniform=false) {
  const {width,height}=row;
  const data=new Uint8ClampedArray(width*height*4);
  const diff=Number(row.id.slice(1));
  const foreground=[159+diff,28,37,255], background=[205,150+diff,123,255];
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const inside=x>=80 && y>=70 && x<152 && y<122;
    data.set(inside && !uniform ? foreground : background, 4*(y*width+x));
  }
  return {width,height,data};
}

test('batch requires independent patients and consistent date, reviewer and source identities',()=>{
  assert.deepEqual(checkDataset(dataset()),{trainCount:1,validationCount:1,testCount:1});
  assert.throws(()=>checkDataset([]));
  assert.throws(()=>checkDataset(dataset().slice(0,2)),/Separe pessoas/);
  for (const change of [
    r=>r.annotation.patient='P00001', r=>r.annotation.lesion='L00001',
    r=>r.annotation.visit='V00001', r=>r.annotation.date='2025-02-29',
    r=>r.annotation.grade=6, r=>r.annotation.split='teste-final',
    r=>r.reviewers=['R01','R001'], r=>r.reviewers.length=1,
    r=>r.path='../I0002.jpg', r=>r.sha256=dataset()[0].sha256,
    r=>{r.id='I00001';r.path='I00001.jpg';},
    r=>r.second=[], r=>r.first[1].x=241,
    r=>r.annotation.points.reverse().splice(1,2,...rectangle().slice(1,3)),
    r=>r.suggestion[0].y=NaN,
  ]) {
    const rows=dataset();
    change(rows[1]);
    assert.throws(()=>checkDataset(rows),String(change));
  }
});

test('a real fit gives a plausible polygon and does not request reserved photos until final',async()=>{
  const rows=dataset();
  const reads=[],progress=[];
  const read=async r=>{ reads.push(r.id); return photo(r); };
  const {metrics,model}=await runBatch(rows,read,v=>progress.push(v));
  assert.deepEqual(reads,['I0001','I0002']);
  assert.deepEqual(progress,[{done:0,total:2},{done:1,total:2},{done:2,total:2}]);
  assert.equal(metrics.testDice,null);
  assert.equal(metrics.baselineDice,1);
  assert.equal(metrics.agreement,1);
  assert.equal(metrics.coverage,1);
  assert.ok(metrics.dice>0.9 && metrics.dice<1 && metrics.iou>0.85);
  assert.ok(Math.abs(metrics.iou-metrics.dice/(2-metrics.dice))<1e-10);
  assert.equal(model.weights.length,12);
  assert.ok(model.weights.some(w=>Math.abs(w)>0.01));
  const restored=JSON.parse(JSON.stringify(model));
  const points=predictDraft(photo(rows[1]),restored);
  assert.ok(points.length>=3 && points.length<=64);
  assert.ok(Math.abs(polygonAreaPx(points,240,200)-72*52)<500);
  reads.length=0;
  rows[2].annotation.points=rectangle(15,15,20,20);
  const final=await runBatch([...rows].reverse(),read,()=>{},true,restored);
  assert.deepEqual(reads,['I0001','I0002','I0003']);
  assert.deepEqual(final.model,model);
  assert.deepEqual(final.metrics,{...metrics,testDice:0});
  assert.deepEqual(predictDraft(photo(rows[1]),final.model),points);
  assert.deepEqual(predictDraft(photo(rows[2]),final.model),predictDraft(photo(rows[2]),model));
  for (const invalid of [null,{...model,weights:Array(12).fill(0)},{...model,threshold:0.01}]) {
    reads.length=0;
    await assert.rejects(runBatch(rows,read,()=>{},true,invalid),/não foram abertas/);
    assert.deepEqual(reads,['I0001','I0002']);
  }
});

test('scores are macro-averaged per person, with abstention counting as a zero',async()=>{
  const rows=dataset();
  for (const i of [4,5]) {
    const extra=row(i,'validacao');
    extra.annotation.patient='P00004';
    extra.suggestion=[];
    extra.first=rectangle(10,10,12,12);
    rows.push(extra);
  }
  const {metrics}=await runBatch(rows,r=>photo(r,r.id==='I0002'));
  assert.equal(metrics.validationCount,3);
  assert.equal(metrics.coverage,0.5);
  assert.equal(metrics.agreement,0.5);
  assert.equal(metrics.baselineDice,0.5);
  assert.ok(metrics.dice>0.45 && metrics.dice<0.5);
  const refused=await runBatch(dataset(),r=>photo(r,r.id==='I0002'));
  assert.equal(refused.metrics.coverage,0);
  assert.equal(refused.metrics.iou,0);
  assert.equal(refused.metrics.dice,0);
});

test('training uses the approved boundary and no original suggestion or Wagner grade',async()=>{
  const rows=dataset();
  const base=await runBatch(rows,r=>photo(r));
  rows[0].suggestion=rectangle(12,12,20,20);
  rows[0].annotation.grade=3;
  const same=await runBatch(rows,r=>photo(r));
  assert.deepEqual(same,base);
  rows[0].annotation.points=rectangle(70,60,95,70);
  const changed=await runBatch(rows,r=>photo(r));
  assert.notDeepEqual(changed.model.weights,base.model.weights);
});

test('resized duplicate pixels, malformed and transparent images fail closed',async()=>{
  const rows=dataset();
  await assert.rejects(runBatch(rows,()=>photo(rows[0])),/mesmos pixels/);
  await assert.rejects(runBatch(rows,r=>photo(r),()=>{},'false'));
  for (const change of [
    f=>f.data[3]=0, f=>f.height=800, f=>f.data=new Uint8Array(f.data),
    f=>f.width=1, f=>f.data=f.data.slice(4),
  ]) {
    const image=photo(rows[0]);
    change(image);
    await assert.rejects(runBatch(rows,()=>image));
  }
  const cropped=photo({...rows[0],height:180});
  await assert.rejects(runBatch(rows,()=>cropped),/proporção/);
  const frame=photo(rows[0]);
  const {model}=await runBatch(rows,r=>photo(r));
  for (const invalid of [
    null,{}, {...model,version:0}, {...model,threshold:0}, {...model,weights:[1]},
    {...model,weights:Array(12).fill(NaN)}, {...model,weights:Array(12).fill(101)},
  ]) assert.deepEqual(predictDraft(frame,invalid),[]);
  assert.deepEqual(predictDraft(photo(rows[0],true),model),[]);
  frame.data[3]=0;
  assert.deepEqual(predictDraft(frame,model),[]);
});

test('worker reads one blob at a time, authenticates bytes, checks dimensions and closes',async t=>{
  const rows=dataset();
  const blobs=new Map();
  for (const r of rows) {
    const blob=new Blob([r.id],{type:'image/jpeg'});
    r.sha256=Buffer.from(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).toString('hex');
    blobs.set(r.id,blob);
  }
  let released=0;
  t.after(()=>{
    delete globalThis.self;
    delete globalThis.createImageBitmap;
    delete globalThis.OffscreenCanvas;
  });
  globalThis.createImageBitmap=async blob=>({
    id:await blob.text(),width:240,height:200,close(){released++;},
  });
  globalThis.OffscreenCanvas=class {
    getContext() { return this; }
    drawImage(bitmap) { this.bitmap=bitmap; }
    getImageData() { return photo(rows.find(r=>r.id===this.bitmap.id)); }
  };
  async function processBatch(n,reply) {
    const events=[], channel=new EventTarget();
    const closed=Promise.withResolvers();
    const receive=data=>channel.dispatchEvent(new MessageEvent('message',{data}));
    globalThis.self=Object.assign(channel,{
      close:()=>closed.resolve(),
      postMessage:event=>{
        events.push(event);
        if (event.type==='load') queueMicrotask(()=>receive(reply(event.id)));
      },
    });
    await import('../src/lib/trainingWorker.js?test='+n);
    receive({rows,final:false});
    await closed.promise;
    return events;
  }
  const events=await processBatch(1,id=>({id,blob:blobs.get(id)}));
  assert.deepEqual(events.filter(e=>e.type==='load').map(e=>e.id),['I0001','I0002']);
  assert.equal(events.at(-1).type,'result');
  assert.ok(events.at(-1).metrics.dice>0.9);
  assert.equal(released,2);
  const badHash=await processBatch(2,id=>({id,blob:blobs.get('I0003')}));
  assert.equal(badHash.at(-1).type,'error');
  assert.match(badHash.at(-1).message,/não corresponde/);
  assert.equal(released,2);
  const badId=await processBatch(3,id=>({id:'I0003',blob:blobs.get(id)}));
  assert.equal(badId.at(-1).type,'error');
  assert.equal(released,2);
  rows[0].width++;
  const badSize=await processBatch(4,id=>({id,blob:blobs.get(id)}));
  assert.equal(badSize.at(-1).type,'error');
  assert.equal(released,3);
});
