// Experimental staff drafting tool. Thresholds govern abstention, not clinical confidence.
// Trained on FUSeg train, see research/fuseg. No patient data or requests leave the browser.
import model from './segmentWeights.js';
import { polygonAreaPx } from './woundTrend.js';

const N = 128;
const stride = N + 1;
const reject = issue => ({ issue });

function samples({ data, width, height }) {
  const values = new Float32Array(N * N);
  const table = Array.from({ length: 5 }, () => new Float64Array(stride * stride));
  const f = new Float32Array(42);
  const metrics = new Float64Array(5);
  const loc = i => i < 0 ? 0 : Math.min(N, i);
  // Integral images give the local mean and spread in four neighborhoods.
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const bottom = Math.round((y + 1) * height / N);
    const right = Math.round((x + 1) * width / N);
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = Math.round(y * height / N); j < bottom; j++) {
      for (let k = Math.round(x * width / N); k < right; k++) {
        const i = 4 * (j * width + k);
        if (data[i + 3] < 255) return null;
        r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
      }
    }
    r /= n; g /= n; b /= n;
    const p = (y + 1) * stride + x + 1;
    metrics[0] = r; metrics[1] = g; metrics[2] = b;
    metrics[3] = ((r + 2 * g + b) / 4) ** 2; metrics[4] = (r - g) ** 2;
    for (let k = 0; k < 5; k++) {
      const a = table[k];
      a[p] = metrics[k] + a[p - 1] + a[p - stride] - a[p - stride - 1];
    }
  }
  let min = Infinity, max = -Infinity;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let j = 0;
    for (const d of [0, 2, 6, 14, 25]) {
      const top = loc(y - d) * stride, left = loc(x - d);
      const bottom = loc(y + d + 1) * stride, right = loc(x + d + 1);
      const count = (bottom - top) / stride * (right - left);
      for (let k = 0; k < 5; k++) {
        const a = table[k];
        metrics[k] = (a[bottom + right] - a[bottom + left] - a[top + right] + a[top + left]) / count;
      }
      const r = metrics[0], g = metrics[1], b = metrics[2];
      const light = (r + 2 * g + b) / 4, red = r - g;
      f[j++] = r; f[j++] = g; f[j++] = b;
      if (!d) {
        const s = Math.max(1,r+g+b);
        f[j++] = r/s; f[j++] = g/s; f[j++] = light; f[j++] = red;
        f[j++] = g-b; f[j++] = b-r; f[j++] = Math.hypot(x+0.5-N/2,y+0.5-N/2)/N;
        min = Math.min(min, light); max = Math.max(max, light);
      } else {
        f[j++] = red; f[j++] = f[5]-light; f[j++] = f[6]-red;
        f[j++] = Math.sqrt(Math.max(0,metrics[3]-light*light));
        f[j++] = Math.sqrt(Math.max(0,metrics[4]-red*red));
      }
    }
    let score = model.bias;
    for (const tree of model.trees) {
      let node = tree[0];
      while (typeof node !== 'number') node = tree[f[node[0]] <= node[1] ? node[2] : node[3]];
      score += node;
    }
    values[y * N + x] = 1/(1+Math.exp(-score));
  }
  return max - min >= 20 ? values : null;
}

function regions(scores, seed) {
  const mask = new Uint8Array(N * N);
  const components = [];
  for (let y=1; y<N-1; y++) for (let x=1; x<N-1; x++) {
    const i=y*N+x;
    let votes = 0;
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      if (scores[i + dy*N + dx] >= 0.45) votes++;
    }
    if (votes >= 5) mask[i]=1;
  }
  for (let i=0;i<mask.length;i++) {
    if (mask[i]!==1) continue;
    const cells=[i];
    let mass=0, peak=0, clipped=false, hit=false;
    mask[i]=2;
    for (const p of cells) {
      const x=p%N, y=Math.floor(p/N);
      if (x<=1 || y<=1 || x>=N-2 || y>=N-2) clipped=true;
      if (p===seed) hit=true;
      peak=Math.max(peak,scores[p]); mass+=scores[p];
      for (const q of [p-1,p+1,p+N,p-N]) if (mask[q]===1) {
        cells.push(q); mask[q]=2;
      }
    }
    if ((seed===null || hit) && cells.length>=24) components.push({cells,mass,peak,clipped});
  }
  return components.sort((a,b)=>b.mass-a.mass);
}

// Follow the outer loop clockwise, keeping the selected component to the right.
// Reject self-contact and excessive holes instead of inventing an outline.
function polygon(cells, width, height) {
  const selected = new Set(cells);
  const edges = new Map();
  const sides = [-N,1,N,-1], corners=[0,1,stride+1,stride,0];
  for (const i of cells) {
    const top=Math.floor(i/N)*stride+i%N;
    for (let k=0;k<4;k++) if (!selected.has(i+sides[k])) {
      if (edges.has(top+corners[k])) return null;
      edges.set(top+corners[k],top+corners[k+1]);
    }
  }
  const start=Math.min(...edges.keys());
  const loop=[];
  let p=start;
  do {
    if (!edges.has(p)) return null;
    loop.push({x:p%stride,y:Math.floor(p/stride)});
    const next=edges.get(p); edges.delete(p); p=next;
  } while (p!==start);
  const points=[];
  const step=Math.max(2,Math.ceil(loop.length/64));
  for (let i=0;i<loop.length;i+=step) {
    const a=loop[(i+loop.length-1)%loop.length], b=loop[i], c=loop[(i+1)%loop.length];
    points.push({x:width*(a.x+2*b.x+c.x)/(4*N),y:height*(a.y+2*b.y+c.y)/(4*N)});
  }
  try {
    const area=polygonAreaPx(points,width,height);
    if (Math.abs(area*N*N/(width*height*cells.length)-1)>0.18) return null;
    return points;
  } catch { return null; }
}

export function proposeContour(image, seed=null) {
  const {width,height,data}=image||{};
  if (!Number.isInteger(width)||!Number.isInteger(height)||Math.min(width,height)<160||
      Math.max(width,height)>800||!(data instanceof Uint8ClampedArray)||data.length!==4*width*height) return reject('resolution');
  if (seed!==null && (!Number.isFinite(seed?.x)||!Number.isFinite(seed?.y)||
      seed.x<0||seed.y<0||seed.x>=width||seed.y>=height)) return reject('seed');
  const scores=samples(image);
  if (!scores) return reject('contrast');
  const target=seed===null?null:Math.floor(seed.y*N/height)*N+Math.floor(seed.x*N/width);
  return draftFromGrid(scores,width,height,target);
}

// Both research models use this identical 128 x 128 post-processing step.
export function draftFromGrid(scores, width, height, target=null) {
  const [first,second]=regions(scores,target);
  if (!first) return reject(target!==null?'seed':'weak');
  if (second && second.mass>first.mass*0.40) return reject('multiple');
  if (first.clipped || first.cells.length>N*N*0.38) return reject('border');
  if (first.peak<0.74 || first.mass/first.cells.length<0.58) return reject('weak');
  const points=polygon(first.cells,width,height);
  return points?{points}:reject('irregular');
}
