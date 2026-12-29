import { predictDraft } from './trainingBatch.js';
import { draftIssue } from './trainingEditor.js';

export const phases = {
  pending:'Primeira leitura', second:'Segunda leitura', resolve:'Conciliar leituras',
  approved:'Aprovada', excluded:'Fora do lote',
};
export const phase = row => row.status==='second' && row.reviewed && !row.mine ? 'Confirmar consenso' :
  row.status==='second' && row.reviewed ? 'Aguardando outra leitura' : phases[row.status];

export function actionable(row,admin) {
  return (admin && row.status==='pending') || (row.status==='resolve' && row.reviewed)
    || (row.status==='second' && (row.reviewed ? !row.mine : !admin));
}
export function selectRows(rows,admin,filter,text) {
  const code=text.trim().toUpperCase();
  return rows.filter(r=>r.id.includes(code) && (
    filter==='all' || filter===r.status || (filter==='mine' && actionable(r,admin))
    || (admin && filter==='manual' && !r.proposed) || (admin && filter==='draft' && r.proposed)
  ));
}
export function totals(rows) {
  const approved=rows.filter(r=>r.status==='approved');
  const proposed=rows.filter(r=>r.proposed).length;
  const corrected=approved.filter(r=>r.changed===true).length;
  const accepted=approved.filter(r=>r.changed===false).length;
  const excluded=rows.filter(r=>r.status==='excluded').length;
  const manual=approved.length-corrected-accepted;
  return {total:rows.length,proposed,corrected,accepted,manual,approved:approved.length,
    excluded,waiting:rows.length-approved.length-excluded};
}

export async function fetchQueue(client,signal) {
  const rows=[],ids=new Set();
  for (let start=0;;start+=200) {
    const {data,error}=await client.rpc('training_index').order('id').range(start,start+199).abortSignal(signal);
    if (error || !Array.isArray(data)) throw Error();
    for (const row of data) {
      if (!/^I\d{4,8}$/.test(row?.id) || ids.has(row.id) || !Object.hasOwn(phases,row.status)) throw Error();
      ids.add(row.id);
      rows.push(row);
    }
    if (data.length<200) return rows;
  }
}

export async function verifiedPhoto(client,id,signal) {
  const {data:photo,error}=await client.rpc('training_photo',{p_id:id}).abortSignal(signal);
  if (error || !photo || photo.id!==id || !/^I\d{4,8}$/.test(id) || photo.path!==id+'.jpg' ||
      !Number.isInteger(photo.revision) || !Number.isInteger(photo.width) || !Number.isInteger(photo.height)
      || photo.width<1 || photo.height<1 || photo.width*photo.height>40000000) throw Error();
  const {data:blob,error:unavailable}=await client.storage.from('research-training')
    .download(photo.path,{},{signal,cache:'no-store'});
  if (unavailable || !blob || blob.type!=='image/jpeg' || !blob.size || blob.size>8388608) throw Error();
  const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  if (Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')!==photo.sha256) throw Error();
  signal.throwIfAborted();
  return {photo,blob};
}

export async function assistedDraft(blob,photo,active) {
  if (!active || !photo.canReview || photo.status!=='pending') return null;
  const bitmap=await createImageBitmap(blob);
  const canvas=document.createElement('canvas');
  try {
    if (bitmap.width!==photo.width || bitmap.height!==photo.height) throw Error();
    const ratio=Math.min(1,800/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.round(bitmap.width*ratio);
    canvas.height=Math.round(bitmap.height*ratio);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const points=predictDraft(ctx.getImageData(0,0,canvas.width,canvas.height),active.model)
      .map(p=>({x:Math.round(100*p.x*bitmap.width/canvas.width)/100,y:Math.round(100*p.y*bitmap.height/canvas.height)/100}));
    return {id:active.id,points:draftIssue(points,bitmap.width,bitmap.height)?[]:points};
  } finally { bitmap.close(); canvas.width=canvas.height=0; }
}
