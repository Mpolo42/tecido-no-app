// Research only. No persistence, network calls, or patient-facing decisions.
import { polygonAreaPx } from './woundTrend.js';
import { draftFromGrid } from './segmentModel.js';

const N = 128, CELLS = N * N;
const D = 12, SAMPLES = 192, L2 = 0.001;
const THRESHOLDS = [0.50, 0.55, 0.45, 0.60, 0.40, 0.65, 0.35, 0.70, 0.30];
const splits = ['treino', 'validacao', 'teste'];

function check(ok, message = 'Confira os dados e os contornos das fotos aprovadas.') {
  if (!ok) throw new Error(message);
}

function code(value, prefix) {
  check(typeof value==='string' && value[0]===prefix &&
    (prefix==='R' ? /^R\d{2,5}$/ : /^[IPLV]\d{4,8}$/).test(value));
  return Number(value.slice(1));
}

function link(map, key, value, message) {
  check(!map.has(key) || map.get(key)===value, message);
  map.set(key,value);
}

function checkPolygon(points, row) {
  check(Array.isArray(points) && points.length<=256);
  polygonAreaPx(points,row.width,row.height);
}

export function checkDataset(rows) {
  check(Array.isArray(rows) && rows.length>0, 'Aguarde as primeiras aprovações com metadados completos.');
  const people = new Map(), lesions = new Map(), visits = new Map();
  const ids = new Set(), hashes = new Set();
  const counts = [0,0,0];
  const today = new Date().toISOString().slice(0,10);
  for (const row of rows) {
    check(row?.annotation && row.path===row.id+'.jpg' && typeof row.sha256==='string' &&
      /^[0-9a-f]{64}$/.test(row.sha256) && row.width*row.height<=40_000_000);
    const id = code(row.id,'I');
    check(!ids.has(id) && !hashes.has(row.sha256),'Há uma foto ou um código de foto repetido.');
    ids.add(id);
    hashes.add(row.sha256);
    const {patient, lesion, visit, date, split, points, grade} = row.annotation;
    const pid = code(patient,'P'), lid = code(lesion,'L'), vid = code(visit,'V');
    const day = new Date(date);
    check(typeof date==='string' && date>='1900-01-01' && date<=today &&
      Number.isFinite(day.valueOf()) && date===day.toISOString().slice(0,10));
    check(grade==null || (Number.isInteger(grade) && grade>=0 && grade<=5));
    check(splits.includes(split));
    counts[splits.indexOf(split)]++;
    link(people,pid,split,'Há uma pessoa em mais de um conjunto.');
    link(lesions,lid,pid,'Uma mesma lesão foi atribuída a pessoas diferentes.');
    link(visits,vid,[pid,lid,date].join('/'),'Confira as datas e os vínculos da visita.');
    check(Array.isArray(row.reviewers) && row.reviewers.length===2 &&
      code(row.reviewers[0],'R')!==code(row.reviewers[1],'R'),'São necessários dois revisores diferentes.');
    checkPolygon(points,row);
    checkPolygon(row.first,row);
    checkPolygon(row.second,row);
    check(Array.isArray(row.suggestion));
    if (row.suggestion.length) checkPolygon(row.suggestion,row);
  }
  check(counts.every(Boolean),'Separe pessoas diferentes para treino, validação e teste.');
  return {trainCount:counts[0],validationCount:counts[1],testCount:counts[2]};
}

// Pixel centre fill, left-inclusive / right-exclusive. All reference polygons
// use the original image coordinates, predictions use the resized frame.
function mask(points, source, width, height) {
  const result = new Uint8Array(width*height);
  if (!points.length) return result;
  const rows = Array.from({length:height},()=>[]);
  const pts = points.map(p=>({x:p.x*width/source.width,y:p.y*height/source.height}));
  for (let i=0; i<pts.length; i++) {
    const a = pts[i], b = pts[(i+1)%pts.length];
    const start = Math.ceil(Math.min(a.y,b.y)-0.5);
    const end = Math.ceil(Math.max(a.y,b.y)-0.5);
    for (let y=start; y<end; y++) {
      const x = a.x + (y+0.5-a.y)*(b.x-a.x)/(b.y-a.y);
      rows[y].push(Math.ceil(x-0.5));
    }
  }
  let area = 0;
  for (let y=0; y<height; y++) {
    const xs = rows[y].sort((a,b)=>a-b);
    check(xs.length%2===0);
    for (let i=0; i<xs.length; i+=2) {
      area += xs[i+1]-xs[i];
      result.fill(1, y*width+xs[i], y*width+xs[i+1]);
    }
  }
  check(area>=4 && area<=result.length-4,'Uma das marcações não delimita área ou fundo suficiente na grade.');
  return result;
}

function validFrame(frame) {
  const {width,height,data}=frame || {};
  return Number.isInteger(width) && Number.isInteger(height) &&
    Math.min(width,height)>=160 && Math.max(width,height)<=800 &&
    data instanceof Uint8ClampedArray && data.length===4*width*height;
}

// Model v1. A fixed sampling grid, RGB and chromaticity, colour contrast
// with two neighbourhoods and distance from centre. No metadata as features.
function extract({width,height,data}) {
  const features = new Float32Array(CELLS*D);
  const stride=N+1, light=new Float64Array(stride*stride), red=new Float64Array(stride*stride);
  let min=1,max=0;
  for (let y=0; y<N; y++) for (let x=0; x<N; x++) {
    const top=Math.round(y*height/N), bottom=Math.round((y+1)*height/N);
    const left=Math.round(x*width/N), right=Math.round((x+1)*width/N);
    let r=0,g=0,b=0;
    for (let j=top; j<bottom; j++) for (let k=left; k<right; k++) {
      const i=4*(j*width+k);
      check(data[i+3]===255,'Use somente fotografias opacas.');
      r+=data[i]; g+=data[i+1]; b+=data[i+2];
    }
    const sum=Math.max(1,r+g+b), f=D*(y*N+x);
    features[f+3]=r/sum;
    features[f+4]=g/sum;
    const norm=(bottom-top)*(right-left)*255;
    r/=norm; g/=norm; b/=norm;
    features[f]=r;
    features[f+1]=g;
    features[f+2]=b;
    features[f+5]=r-g;
    features[f+6]=Math.hypot(x+0.5-N/2,y+0.5-N/2)/N;
    features[f+11]=1;
    const l=(r+2*g+b)/4, pos=(y+1)*stride+x+1;
    min=Math.min(l,min); max=Math.max(l,max);
    light[pos]=l+light[pos-1]+light[pos-stride]-light[pos-stride-1];
    red[pos]=r-g+red[pos-1]+red[pos-stride]-red[pos-stride-1];
  }
  function local(a,x,y,d) {
    const left=Math.max(0,x-d), right=Math.min(N,x+d+1);
    const top=Math.max(0,y-d)*stride, bottom=Math.min(N,y+d+1)*stride;
    return (a[bottom+right]-a[bottom+left]-a[top+right]+a[top+left])*stride/((bottom-top)*(right-left));
  }
  for (let y=0; y<N; y++) for (let x=0; x<N; x++) {
    const f=D*(y*N+x);
    const l=(features[f]+2*features[f+1]+features[f+2])/4;
    features[f+7]=l-local(light,x,y,5);
    features[f+8]=features[f+5]-local(red,x,y,5);
    features[f+9]=l-local(light,x,y,18);
    features[f+10]=features[f+5]-local(red,x,y,18);
  }
  return {features,contrast:max-min};
}

// Deterministic reservoir sampling, per photo and class. Each person has
// equal total weight even when they contributed more than one photograph.
function collect(features,truth,row,photoMass) {
  let seed=code(row.id,'I')+1;
  const buckets=[[],[]], count=[0,0];
  for (let i=0; i< CELLS; i++) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const target=truth[i], seen=++count[target];
    const j=seen<=SAMPLES ? seen-1 : Math.floor(seed*seen/4294967296);
    if (j<SAMPLES) buckets[target][j]=i;
  }
  return buckets.map((indices,label)=>{
    const samples=new Float32Array(D*indices.length);
    indices.forEach((i,j)=>samples.set(features.subarray(i*D,i*D+D),j*D));
    return {samples,label,weight:photoMass/(2*indices.length)};
  });
}

function dot(x,i,weights) {
  let sum=0;
  for (let k=0; k<D; k++) sum+=x[i+k]*weights[k];
  return sum;
}

// Solve the positive-definite Newton system by Cholesky factorisation.
function solve(a,b) {
  const result=Array(D).fill(0);
  for (let i=0; i<D; i++) {
    let y=b[i];
    for (let j=0; j<=i; j++) {
      let sum=a[i][j];
      for (let k=0; k<j; k++) sum-=a[i][k]*a[j][k];
      a[i][j]=i===j ? Math.sqrt(sum) : sum/a[j][j];
      if (j<i) y-=a[i][j]*result[j];
    }
    result[i]=y/a[i][i];
  }
  for (let i=D-1; i>=0; i--) {
    for (let j=i+1; j<D; j++) result[i]-=a[j][i]*result[j];
    result[i]/=a[i][i];
  }
  return result;
}

function fit(batches) {
  let weights=Array(D).fill(0);
  function loss(candidate) {
    let value=0;
    for (const {samples:x,weight,label} of batches) {
      for (let i=0; i<x.length; i+=D) {
        const z=dot(x,i,candidate);
        value+=weight*(Math.max(z,0)+Math.log1p(Math.exp(-Math.abs(z)))-z*label);
      }
    }
    for (let i=0; i<D-1; i++) value+=0.5*L2*candidate[i]**2;
    return value;
  }
  for (let step=0; step<50; step++) {
    const h=Array.from({length:D},()=>new Float64Array(D));
    const g=new Float64Array(D);
    for (const {samples:x,weight,label} of batches) {
      for (let i=0; i<x.length; i+=D) {
        const p=1/(1+Math.exp(-dot(x,i,weights)));
        for (let j=0; j<D; j++) {
          g[j]+=x[i+j]*weight*(p-label);
          const v=x[i+j]*weight*p*(1-p);
          for (let k=0; k<=j; k++) h[j][k]+=v*x[i+k];
        }
      }
    }
    for (let i=0; i<D-1; i++) {
      h[i][i]+=L2;
      g[i]+=L2*weights[i];
    }
    if (Math.hypot(...g)<1e-8 && weights.every(v=>Number.isFinite(v) && Math.abs(v)<=100)) return weights;
    const delta=solve(h,g);
    const current=loss(weights);
    let rate=1, candidate;
    do {
      candidate=weights.map((v,i)=>v-rate*delta[i]);
      rate*=0.5;
    } while (loss(candidate)>current && rate>1e-8);
    weights=candidate;
  }
  throw Error('O treino não convergiu. Confira as marcações e a diversidade das fotos.');
}

function logits(frame,weights) {
  const {features,contrast}=extract(frame);
  if (contrast<20/255) return null;
  const scores=new Float32Array(CELLS);
  for (let i=0; i<CELLS; i++) scores[i]=dot(features,i*D,weights);
  return scores;
}

function draft(scores,frame,threshold) {
  if (!scores) return [];
  // Recenter probabilities for the existing component rule at 0.45.
  const shift=Math.log(0.45/0.55)-Math.log(threshold/(1-threshold));
  const probability=scores.map(z=>1/(1+Math.exp(-z-shift)));
  return draftFromGrid(probability,frame.width,frame.height).points || [];
}

export function predictDraft(frame,model) {
  if (!validFrame(frame) || model?.version!==1 || !THRESHOLDS.includes(model.threshold) ||
      !Array.isArray(model.weights) || model.weights.length!==D) return [];
  for (const v of model.weights) if (!Number.isFinite(v) || Math.abs(v)>100) return [];
  try {
    return draft(logits(frame,model.weights),frame,model.threshold);
  } catch {
    return [];
  }
}

function overlap(a,b) {
  let hit=0,total=0;
  for (let i=0; i<a.length; i++) {
    hit+=a[i]&b[i];
    total+=a[i]+b[i];
  }
  return {dice:2*hit/total,iou:hit/(total-hit)};
}

function metricsForPatient() {
  const byPatient=new Map();
  return {
    add(pid,values) {
      if (!byPatient.has(pid)) byPatient.set(pid,[]);
      byPatient.get(pid).push(values);
    },
    mean() {
      const average=rows=>Object.fromEntries(Object.keys(rows[0]).map(
        k=>[k,rows.reduce((n,r)=>n+r[k],0)/rows.length]));
      return average([...byPatient.values()].map(average));
    },
  };
}

export async function runBatch(rows,load,onProgress=()=>{},final=false,frozen=null) {
  check(typeof final==='boolean');
  const counts=checkDataset(rows);
  const groups=splits.map(split=>rows.filter(r=>r.annotation.split===split)
    .sort((a,b)=>code(a.id,'I')-code(b.id,'I')));
  const [training,validation,testing]=groups;
  const total=training.length+validation.length+(final ? testing.length : 0);
  const seen=new Set();
  let done=0;
  async function read(row) {
    const frame=await load(row);
    check(validFrame(frame),'Foto incompatível com a resolução do modelo.');
    const sx=frame.width/row.width, sy=frame.height/row.height;
    check(sx<=1 && sy<=1 && Math.abs(sx-sy)<=0.5/row.width+0.5/row.height,
      'A proporção da foto não corresponde à imagem revisada.');
    const signature=await crypto.subtle.digest('SHA-256',frame.data);
    const key=[frame.width,frame.height,...new Uint8Array(signature)].join('-');
    check(!seen.has(key),'Há fotos com os mesmos pixels após o redimensionamento.');
    seen.add(key);
    return frame;
  }
  const photos=new Map(), batches=[];
  for (const r of training) {
    const pid=code(r.annotation.patient,'P');
    photos.set(pid,(photos.get(pid)||0)+1);
  }
  onProgress({done,total});
  for (const row of training) {
    const frame=await read(row);
    const {features}=extract(frame);
    const truth=mask(row.annotation.points,row,N,N);
    const mass=1/(photos.size*photos.get(code(row.annotation.patient,'P')));
    batches.push(...collect(features,truth,row,mass));
    onProgress({done:++done,total});
  }
  const weights=fit(batches);
  batches.length=0;
  async function evaluate(set,thresholds) {
    const scores=thresholds.map(metricsForPatient);
    for (const row of set) {
      const frame=await read(row);
      const z=logits(frame,weights);
      const toMask=points=>mask(points,row,frame.width,frame.height);
      const truth=toMask(row.annotation.points);
      const agreement=overlap(toMask(row.first),toMask(row.second)).dice;
      const baselineDice=overlap(toMask(row.suggestion),truth).dice;
      for (let i=0; i<thresholds.length; i++) {
        const points=draft(z,frame,thresholds[i]);
        const prediction=mask(points,frame,frame.width,frame.height);
        scores[i].add(code(row.annotation.patient,'P'),{
          ...overlap(prediction,truth), agreement, baselineDice, coverage:Number(points.length>0),
        });
      }
      onProgress({done:++done,total});
    }
    return scores.map(s=>s.mean());
  }
  const results=await evaluate(validation,THRESHOLDS);
  const best=results.reduce((k,v,j)=>v.dice>results[k].dice ? j : k,0);
  const model={version:1,weights,threshold:THRESHOLDS[best]};
  if (final) {
    check(frozen?.version===model.version && frozen.threshold===model.threshold &&
      Array.isArray(frozen.weights) && frozen.weights.length===D &&
      weights.every((v,i)=>v===frozen.weights[i]),
    'O ajuste mudou desde o treino inicial. As imagens de teste não foram abertas.');
  }
  const testDice=final ? (await evaluate(testing,[model.threshold]))[0].dice : null;
  return {model, metrics:{...counts,...results[best],testDice}};
}
