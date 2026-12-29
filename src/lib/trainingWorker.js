import { runBatch } from './trainingBatch.js';

// The parent supplies one authorised Blob at a time. No network client, token,
// storage or decoded images are retained in the worker after a batch.
function requestPhoto(row) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(null),90_000);
    function finish(blob) {
      clearTimeout(timer);
      self.removeEventListener('message',receive);
      if (blob instanceof Blob && blob.type==='image/jpeg' && blob.size>0 && blob.size<=60*1024*1024) {
        resolve(blob);
      } else {
        reject(Error('Não foi possível ler uma foto do lote. Atualize a sessão e confira o acervo.'));
      }
    }
    function receive({data}) {
      finish(data?.id===row.id ? data.blob : null);
    }
    self.addEventListener('message',receive);
    self.postMessage({type:'load',id:row.id});
  });
}

async function load(row) {
  const blob=await requestPhoto(row);
  const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
  const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  if (hash!==row.sha256) throw Error('A foto recebida não corresponde à revisão aprovada.');
  let bitmap,canvas;
  try {
    bitmap=await createImageBitmap(blob);
    if (bitmap.width!==row.width || bitmap.height!==row.height) throw Error();
    const ratio=Math.min(1,800/Math.max(bitmap.width,bitmap.height));
    const width=Math.round(bitmap.width*ratio), height=Math.round(bitmap.height*ratio);
    canvas=new OffscreenCanvas(width,height);
    const context=canvas.getContext('2d',{willReadFrequently:true});
    context.drawImage(bitmap,0,0,width,height);
    return context.getImageData(0,0,width,height);
  } catch {
    throw Error('Não foi possível decodificar uma foto nas dimensões aprovadas. Verifique o navegador e o acervo.');
  } finally {
    bitmap?.close();
    if (canvas) canvas.width=canvas.height=0;
  }
}

self.addEventListener('message',async ({data})=>{
  try {
    const progress=state=>self.postMessage({type:'progress',...state});
    const result=await runBatch(data.rows,load,progress,data.final,data.frozen);
    self.postMessage({type:'result',...result});
  } catch (cause) {
    // Only forward our own fixed Portuguese validation messages.
    const message=cause?.constructor===Error ? cause.message : 'Treino interrompido. Confira o navegador e os dados do lote.';
    self.postMessage({type:'error',message});
  } finally {
    self.close();
  }
},{once:true});
