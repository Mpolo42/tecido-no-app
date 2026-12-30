import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, FlaskConical, RefreshCw, RotateCcw } from 'lucide-react';
import { checkDataset } from '../lib/trainingBatch.js';

const plain='inline-flex items-center justify-center gap-2 min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const primary='inline-flex items-center justify-center gap-2 min-h-11 rounded-xl bg-indigo-700 text-white px-4 py-2 text-sm font-bold hover:bg-indigo-800 disabled:opacity-50';
const decimal=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:3,maximumFractionDigits:3});
const percent=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
const when=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'});
const score=value=>Number.isFinite(value) ? decimal.format(value) : '—';
const metrics=[
  ['dice','Dice do modelo'],['baselineDice','Dice da sugestão original'],['iou','Interseção sobre união'],
  ['agreement','Dice entre revisores'],['coverage','Cobertura'],['testDice','Dice no teste final'],
];

function compareModels(left,right) {
  const same=left?.datasetMatch && right?.datasetMatch;
  return <section className="mt-6 space-y-3">
    <h3 className="font-bold text-lg">Desempenho por paciente</h3>
    {right && !same && <p className="text-sm rounded-xl bg-amber-50 text-amber-950 p-3">Os lotes podem ter fotos ou revisões diferentes. Compare os indicadores com cautela.</p>}
    <table className="w-full table-fixed text-sm tabular-nums">
      <thead><tr className="border-b border-slate-200">
        <th scope="col" className="w-1/2 text-left pb-2">Indicador</th>
        {[left,right].filter(Boolean).map(v=><th scope="col" className="text-right pb-2" key={v.id}>V{v.id}</th>)}
      </tr></thead>
      <tbody>{metrics.map(([key,label])=><tr className="border-b border-slate-100" key={key}>
        <th scope="row" className="text-left py-2 font-medium text-slate-700">{label}</th>
        {[left,right].filter(Boolean).map(v=><td className="text-right py-2 font-semibold" key={v.id}>
          {key==='coverage' ? percent.format(v.metrics[key]) : score(v.metrics[key])}
        </td>)}
      </tr>)}</tbody>
    </table>
    <p className="text-sm text-slate-600">Os cinco primeiros indicadores usam o grupo de validação. Cada paciente tem o mesmo peso.
      O Dice e a interseção sobre união variam de 0 a 1. Valores maiores indicam maior sobreposição.
      Uma recusa vale zero. A cobertura indica quantas fotos receberam uma sugestão. O traço indica teste ainda não realizado.</p>
  </section>;
}

function VersionHistory({versions,busy,ask}) {
  const [selection,setSelection]=useState(null);
  const [reference,setReference]=useState(null);
  const selected=versions.find(v=>v.id===selection) || versions[0];
  const others=versions.filter(v=>v.id!==selected.id);
  const referenceVersion=others.find(v=>v.id===reference) || others[0];
  const {trainCount,validationCount,testCount}=selected.metrics;
  const options=list=>list.map(v=><option key={v.id} value={v.id}>V{v.id} · {when.format(new Date(v.at))}{v.active?' · em uso':''}</option>);
  const selectClass='mt-1 block w-full min-w-0 min-h-11 rounded-xl border border-slate-300 bg-white px-2 font-normal';
  return <section className="rounded-2xl border border-slate-200 p-4 sm:p-6 bg-white min-w-0">
    <h2 className="text-xl font-bold mb-4">Versões do modelo</h2>
    <div className="grid sm:grid-cols-2 gap-4">
      <label className="min-w-0 text-sm font-semibold">Versão
        <select className={selectClass} disabled={busy} value={selected.id} onChange={e=>setSelection(Number(e.target.value))}>{options(versions)}</select>
      </label>
      {others.length>0 && <label className="min-w-0 text-sm font-semibold">Comparar com
        <select className={selectClass} disabled={busy} value={referenceVersion.id} onChange={e=>setReference(Number(e.target.value))}>{options(others)}</select>
      </label>}
    </div>
    <p className="mt-4 text-sm text-slate-700">V{selected.id} · {trainCount} fotos de treino, {validationCount} de validação e {testCount} de teste.</p>
    <div className="flex flex-wrap gap-2 mt-3">
      {selected.active && <span className="inline-flex items-center gap-2 font-bold text-teal-800"><Check size={18} aria-hidden="true" />Em uso na pesquisa</span>}
      {!selected.current ? <p className="text-amber-900 text-sm">Há revisões desatualizadas. Esta versão só está disponível para consulta.</p>
        : !selected.active && <button type="button" className={plain} disabled={busy} onClick={()=>ask('activate',selected)}>Usar V{selected.id} na pesquisa</button>}
      {selected.current && selected.datasetMatch && selected.allowTest && selected.metrics.testDice===null &&
        <button type="button" className={plain} disabled={busy} onClick={()=>ask('test',selected)}>Avaliar V{selected.id} no teste final</button>}
    </div>
    {selected.metrics.testDice===null && <p className="text-xs text-slate-600 mt-3">O teste final exige a mesma seleção de fotos e revisões usada no treino e pacientes reservados que ainda não participaram do teste.</p>}
    {compareModels(selected,referenceVersion)}
  </section>;
}

function confirmText(action,version) {
  switch (action) {
    case 'train': return 'Treinar com as revisões aprovadas e salvar uma nova versão experimental? As fotos reservadas para teste ficarão fechadas.';
    case 'test': return 'Avaliar V'+version.id+' nos pacientes reservados? Esta avaliação final deve ser feita uma única vez. Após o teste, qualquer ajuste exige um novo grupo independente.';
    case 'activate': return 'Usar V'+version.id+' nas novas sugestões da Central? Os contornos salvos e a análise dos pacientes serão preservados.';
    case 'restore': return 'Restaurar a sugestão original da Central? Todas as versões continuarão no histórico.';
    case 'cancel': return 'Interromper o processamento e descartar este lote? As revisões já aprovadas serão preservadas.';
  }
}

function stop(job) {
  job?.controller.abort();
  job?.worker?.terminate();
}

export default function TrainingModels({client,onBack,onRefresh}) {
  const [snapshot,setSnapshot]=useState(null);
  const [epoch,setEpoch]=useState(0);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [confirm,setConfirm]=useState(null);
  const [progress,setProgress]=useState(null);
  const job=useRef(null);
  const loading=epoch!==snapshot?.epoch;
  const busy=Boolean(progress || confirm || loading);
  const versions=snapshot?.versions || [];
  const active=versions.find(v=>v.active);

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    async function load() {
      try {
        const [history,dataset]=await Promise.all([
          client.rpc('training_versions').abortSignal(signal),
          client.rpc('training_dataset').abortSignal(signal),
        ]);
        if (history.error || dataset.error || !Array.isArray(history.data) || !Array.isArray(dataset.data)) throw Error();
        const versions=history.data.sort((a,b)=>b.id-a.id);
        const rows=dataset.data;
        const counts={trainCount:0,validationCount:0,testCount:0};
        let issue='';
        try {
          Object.assign(counts,checkDataset(rows));
          if (rows.some(r=>!Number.isSafeInteger(r.revision) || r.revision<=0)) issue='Confira as revisões aprovadas.';
        } catch (e) {
          issue=e.constructor===Error ? e.message : 'Confira as revisões do lote.';
          for (const row of rows) {
            if (row?.annotation?.split==='treino') counts.trainCount++;
            if (row?.annotation?.split==='validacao') counts.validationCount++;
            if (row?.annotation?.split==='teste') counts.testCount++;
          }
        }
        if (!signal.aborted) setSnapshot({epoch,versions,rows,counts,issue});
      } catch {
        if (!signal.aborted) setSnapshot({epoch,failed:true});
      }
    }
    load();
    return ()=>{ controller.abort(); stop(job.current); job.current=null; };
  },[client,epoch]);

  function ask(action,version) {
    setConfirm({action,version});
    setNotice('');
    setError('');
  }
  function finish(current,message,success=false) {
    if (job.current!==current) return;
    stop(current);
    job.current=null;
    setProgress(null);
    setConfirm(null);
    if (success) {
      setNotice(message);
      setEpoch(n=>n+1);
    } else setError(message);
  }
  async function activate(current,id) {
    try {
      const {data,error}=await client.rpc('training_activate',{p_version:id}).abortSignal(current.controller.signal);
      if (data!==true || error) throw Error();
      if (job.current!==current) return;
      finish(current,id ? 'V'+id+' selecionada para a pesquisa.' : 'Sugestão original restaurada.',true);
      onRefresh?.();
    } catch {
      finish(current,'Não foi possível confirmar a troca. Atualize a lista para verificar a versão em uso.');
    }
  }
  async function train(current,version) {
    const signal=current.controller.signal;
    try {
      const rows=snapshot.rows;
      if (snapshot.issue || (version && !(version.current && version.datasetMatch && version.allowTest))) throw Error();
      const lookup=new Map(rows.map(row=>[row.id,row]));
      const final=Boolean(version);
      const worker=current.worker=new Worker(new URL('../lib/trainingWorker.js',import.meta.url),{type:'module'});
      const failed=()=>finish(current,'O treinamento foi interrompido. Verifique a conexão, o navegador e as permissões de acesso às fotos.');
      worker.onerror=failed;
      worker.onmessageerror=failed;
      worker.onmessage=async ({data})=>{
        if (signal.aborted) return;
        if (data.type==='error') return finish(current,data.message);
        if (data.type==='progress') {
          setProgress({done:data.done,total:data.total});
        } else if (data.type==='load') {
          try {
            const row=lookup.get(data.id);
            if (!row || (!final && row.annotation.split==='teste')) throw Error();
            const response=await client.storage.from('research-training').download(row.path,{},{signal,cache:'no-store'});
            if (response.error || !response.data) throw Error();
            if (!signal.aborted) worker.postMessage({id:row.id,blob:response.data});
          } catch { failed(); }
        } else if (data.type==='result') {
          setProgress({saving:true});
          setConfirm(null);
          try {
            const revisions=Object.fromEntries(rows.map(r=>[r.id,r.revision]));
            const response=await client.rpc('training_register',{
              p_model:data.model,p_metrics:data.metrics,p_revisions:revisions,
            }).abortSignal(signal);
            if (response.error || response.data!==true) throw Error();
            finish(current,final ? 'Avaliação final registrada no histórico.' : 'Treino completo. Confira os resultados antes de escolher uma versão.',true);
          } catch {
            finish(current,'Não foi possível confirmar o registro. Atualize a lista e confira se as revisões ou o teste reservado mudaram.');
          }
        } else failed();
      };
      worker.postMessage({rows,final,frozen:version?.model});
    } catch {
      finish(current,'Não foi possível iniciar o processamento local. Confira o lote e o suporte do navegador.');
    }
  }
  function proceed() {
    const {action,version}=confirm;
    setConfirm(null);
    if (action==='cancel') {
      if (job.current && !progress?.saving) {
        finish(job.current,'');
        setNotice('Processamento cancelado.');
      }
      return;
    }
    if (job.current) return;
    const current=job.current={controller:new AbortController()};
    if (action==='activate' || action==='restore') {
      setProgress({saving:true});
      activate(current,version?.id ?? 0);
    } else {
      setProgress({done:0,total:0});
      train(current,version);
    }
  }
  return <div className="space-y-5 text-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" disabled={Boolean(progress)} className={plain} onClick={onBack}><ArrowLeft size={18} aria-hidden="true"/>Voltar à fila</button>
      <button type="button" disabled={busy} className={plain} onClick={()=>{setNotice('');setError('');setEpoch(n=>n+1);}}>
        <RefreshCw size={17} aria-hidden="true"/>Atualizar versões
      </button>
    </div>
    {loading ? <p role="status">Conferindo versões e aprovações…</p>
      : snapshot.failed ? <p role="alert">Não foi possível abrir os dados de treino. Confira a sessão e atualize as versões.</p>
        : <>
          <section className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap gap-3 items-center justify-between">
              <h2 className="text-xl font-bold">Treinamento em lote</h2>
              <span className="text-sm font-semibold text-indigo-800">Em uso na pesquisa · {active ? 'V'+active.id : 'Sugestão original'}</span>
            </div>
            <p className="text-sm text-slate-700">O navegador treina o modelo de contornos com as fotos aprovadas por dois revisores. Cada pessoa pertence a um único grupo. A versão escolhida atua só na Central e não classifica o grau de Wagner.</p>
            <dl className="grid grid-cols-3 gap-2 bg-slate-50 py-4 rounded-xl text-center">
              {['Treino','Validação','Teste'].map((name,i)=><div key={name}>
                <dt className="text-xs sm:text-sm text-slate-700">{name}</dt>
                <dd className="text-2xl font-bold tabular-nums">{snapshot.counts[['trainCount','validationCount','testCount'][i]]}</dd>
              </div>)}
            </dl>
            {snapshot.issue && <p className="text-sm text-amber-950 bg-amber-50 p-3 rounded-xl">{snapshot.issue}</p>}
            <div className="flex flex-wrap gap-3 items-center">
              <button className={primary} type="button" disabled={busy || !!snapshot.issue} onClick={()=>ask('train')}>
                <FlaskConical size={18} aria-hidden="true"/>Treinar nova versão
              </button>
              {active && <button type="button" className={plain} disabled={busy} onClick={()=>ask('restore')}>
                <RotateCcw size={17} aria-hidden="true"/>Restaurar sugestão original
              </button>}
            </div>
            {progress && <div className="space-y-2">
              <p role="status">{progress.saving ? 'Registrando alteração…' : progress.total ? 'Processando fotos · '+progress.done+' de '+progress.total : 'Preparando o lote…'}</p>
              {!progress.saving && <>
                <progress className="w-full accent-indigo-700" aria-label="Fotos processadas" value={progress.done} max={progress.total || 1}/>
                <button type="button" className={plain} disabled={!!confirm} onClick={()=>ask('cancel')}>Cancelar processamento</button>
              </>}
            </div>}
            {error && <p className="text-rose-800" role="alert">{error}</p>}
            {notice && <p className="text-teal-900" role="status">{notice}</p>}
          </section>
          {versions.length>0 ? <VersionHistory versions={versions} busy={busy} ask={ask}/>
            : <p className="text-sm text-slate-600">Após o primeiro treino, as versões e os indicadores de qualidade aparecerão aqui.</p>}
        </>}
    {confirm && <Confirmation message={confirmText(confirm.action,confirm.version)} onConfirm={proceed} onCancel={()=>setConfirm(null)} />}
  </div>;
}

function Confirmation({message,onConfirm,onCancel}) {
  const ref=useRef(null);
  useEffect(()=>{
    const modal=ref.current;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  return <dialog ref={ref} className="m-auto p-5 rounded-2xl backdrop:bg-slate-900/60 w-[calc(100%-2rem)] max-w-lg" onCancel={onCancel}
    aria-labelledby="training-confirm">
    <p className="leading-relaxed" id="training-confirm">{message}</p>
    <div className="mt-5 flex flex-wrap gap-3 justify-end">
      <button type="button" className={plain} onClick={onCancel}>Voltar</button>
      <button type="button" className={primary} onClick={onConfirm}>Confirmar</button>
    </div>
  </dialog>;
}
