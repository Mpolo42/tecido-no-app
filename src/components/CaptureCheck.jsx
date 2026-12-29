import { useEffect, useState } from 'react';
import { encodePhoto } from '../lib/intake';
import { decodePhoto } from '../../supabase/functions/_shared/image';
import { inspectFrame, guidance, retakeStats } from '../lib/captureCheck';

async function check(file, signal) {
  // Match the re-encoding and metadata stripping applied to the stored photo.
  const jpeg = await encodePhoto(file);
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(new Blob([decodePhoto(jpeg)],{type:'image/jpeg'}));
  const canvas = document.createElement('canvas');
  try {
    signal.throwIfAborted();
    const ratio = Math.min(1,800/Math.max(bitmap.width,bitmap.height));
    canvas.width = Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height = Math.max(1,Math.round(bitmap.height*ratio));
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return inspectFrame(ctx.getImageData(0,0,canvas.width,canvas.height));
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}

export default function CaptureCheck({file}) {
  const [state,setState]=useState(null);
  useEffect(()=>{
    const controller = new AbortController();
    const signal = controller.signal;
    const record = result => {
      if (signal.aborted) return;
      setState(previous => previous?.file === file ? previous :
        {file,result,retries:retakeStats(previous?.retries,result)});
    };
    check(file,signal).then(record).catch(()=>record({issue:'unavailable'}));
    return ()=>controller.abort();
  },[file]);
  const result=state?.file===file ? state.result : null;
  if (!result) return <p role="status">Verificando o enquadramento neste aparelho…</p>;
  return <section aria-label="Verificação da foto" role="status" className="space-y-2 rounded-xl bg-indigo-50 px-4 py-3 text-sm leading-relaxed text-indigo-950">
    <h4 className="font-bold">Antes de enviar</h4>
    {result.issue!=='unavailable' && <>
      <p>{result.marker?'Marcador de 2 cm reconhecido. Confira a posição e o tamanho impresso.':'Marcador de 2 cm não reconhecido. Você pode continuar sem ele.'}</p>
      <p>{result.automatic?'Foi possível traçar uma região para comparação. Confira o contorno no histórico.':'Esta foto precisa de revisão para entrar na comparação.'}</p>
      {!result.issue && <p>A equipe poderá conferir uma sugestão de contorno. Ela pode incluir pele ou sombras.</p>}
    </>}
    {result.lighting && <p>{guidance[result.lighting]}</p>}
    {result.issue && !result.automatic && <p>{guidance[result.issue]}</p>}
    {state.retries.total>0 && <p>O sistema encontrou um contorno automático em {state.retries.usable} de {state.retries.total} novas tentativas nesta prévia. Ainda será preciso conferir o alinhamento entre as datas.</p>}
    <p className="font-semibold">Você pode manter a foto ou refazê-la. Esta verificação não avalia a saúde da ferida.</p>
  </section>;
}
