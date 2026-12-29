import test from 'node:test';
import assert from 'node:assert/strict';
import { actionable,selectRows,totals,fetchQueue,verifiedPhoto,assistedDraft } from '../src/lib/trainingQueue.js';

const rows=Array.from({length:405},(_,n)=>({
  id:'I'+String(n+1).padStart(4,'0'),status:'pending',proposed:n<301,reviewed:false,mine:false,revision:0,
}));
function listing(provider) {
  return {rpc(name) {
    assert.equal(name,'training_index');
    return {order(field) {
      assert.equal(field,'id');
      return {range(from,to){return {abortSignal:()=>provider(from,to)};}};
    }};
  }};
}
test('fetch the complete authorised index and reject incomplete or overlapping pages',async()=>{
  assert.deepEqual(await fetchQueue(listing((a,b)=>({data:rows.slice(a,b+1)}))),rows);
  await assert.rejects(fetchQueue(listing(()=>({data:rows.slice(0,200)}))));
  await assert.rejects(fetchQueue(listing(a=>a ? {error:true} : {data:rows.slice(0,200)})));
  await assert.rejects(fetchQueue(listing(()=>({data:[{...rows[0],status:'other'}]}))));
});
test('blind reader only sees their own queue and cannot filter for suggestions',()=>{
  assert.equal(selectRows(rows,false,'draft','').length,0);
  assert.equal(selectRows(rows,true,'manual','').length,104);
  assert.deepEqual(selectRows(rows,true,'all',' i0001 '),[rows[0]]);
  const second={...rows[0],status:'second'};
  assert.equal(actionable(second,false),true);
  assert.equal(actionable(second,true),false);
  assert.equal(actionable({...second,mine:true,reviewed:true},true),false);
  assert.equal(actionable({...second,mine:false,reviewed:true},true),true);
});
test('rates separate exclusions, manual contours, and reviewed suggestions',()=>{
  const approved={...rows[0],status:'approved'};
  assert.deepEqual(totals([{...approved,changed:false},{...approved,changed:true},{...approved,proposed:false,changed:null},
    {...rows[0],status:'excluded'},rows[1]]),
  {total:5,approved:3,waiting:1,excluded:1,manual:1,corrected:1,accepted:1,proposed:4});
});
test('unlinked paths, altered blobs, and unexpected dimensions never enter the editor',async()=>{
  const photo={...rows[0],path:'I0001.jpg',width:300,height:200};
  const blob=new Blob(['synthetic'],{type:'image/jpeg'});
  const signal=new AbortController().signal;
  let reads=0;
  const client={rpc:()=>({abortSignal:()=>({data:photo})}),storage:{from:name=>{
    assert.equal(name,'research-training');
    return {download:()=>{reads++;return {data:blob};}};
  }}};
  photo.path='../photo.jpg';
  await assert.rejects(verifiedPhoto(client,photo.id,signal));
  assert.equal(reads,0);
  photo.path='I0001.jpg';
  await assert.rejects(verifiedPhoto(client,photo.id,signal));
  photo.sha256=Buffer.from(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())).toString('hex');
  assert.deepEqual(await verifiedPhoto(client,photo.id,signal),{photo,blob});
  photo.width=0;
  await assert.rejects(verifiedPhoto(client,photo.id,signal));
  assert.equal(reads,2);
  assert.equal(await assistedDraft(blob,{canReview:true,status:'second'},{id:1}),null);
});
