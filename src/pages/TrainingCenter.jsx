import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronRight, FlaskConical, RefreshCw, Search } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { actionable, assistedDraft, fetchQueue, phase, phases, selectRows, totals, verifiedPhoto } from '../lib/trainingQueue.js';

const TrainingReview=lazy(()=>import('../components/TrainingReview'));
const TrainingModels=lazy(()=>import('../components/TrainingModels'));
const primary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold bg-indigo-700 text-white hover:bg-indigo-800 disabled:opacity-50';
const secondary='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50';
const notice='rounded-xl bg-teal-50 p-3 text-teal-950';
const warn='rounded-xl bg-rose-50 p-3 text-rose-900';
const percent=(n,d)=>d?new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1}).format(n/d):'—';
const pageSize=12;
const focusTop=()=>window.scrollTo({top:0,behavior:'instant'});

function Overview({rows,admin}) {
  const t=totals(rows), proposed=t.accepted+t.corrected;
  const bars=[
    ['Aprovadas',t.approved,'bg-teal-600'],['Em revisão',rows.filter(r=>['second','resolve'].includes(r.status)).length,'bg-indigo-500'],
    ['Não iniciadas',rows.filter(r=>r.status==='pending').length,'bg-slate-300'],['Fora do lote',t.excluded,'bg-amber-500'],
  ];
  return <section aria-label="Progresso da pesquisa" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-lg font-bold">{t.total} {t.total===1?'fotografia':'fotografias'} {admin?'no acervo':'na sua fila'}</h2>
      <p className="text-sm font-semibold text-teal-800">{t.approved} aprovadas · {percent(t.approved,t.total)}</p>
    </div>
    <div className="my-4 flex h-3 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      {t.total>0 && bars.map(([label,n,color])=><div key={label} className={color} style={{width:n*100/t.total+'%'}} />)}
    </div>
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">{bars.map(([label,n,color])=><div key={label}>
      <dt className="flex items-center gap-2 text-sm text-slate-700"><span className={'size-2.5 rounded-sm '+color} />{label}</dt>
      <dd className="ml-4 mt-1 text-2xl font-bold tabular-nums">{n}</dd>
    </div>)}</dl>
    {admin && <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 text-sm md:grid-cols-2">
      <div><p className="font-semibold">Modelo original</p>
        <p>{t.proposed} com sugestão · {t.total-t.proposed} sem sugestão</p>
        <p className="text-slate-600">Cobertura de {percent(t.proposed,t.total)}. A equipe confere cada contorno.</p>
      </div>
      <div><p className="font-semibold">Resultado das revisões</p>
        {proposed ? <p>{t.accepted} sem ajustes ({percent(t.accepted,proposed)}) · {t.corrected} corrigidas ({percent(t.corrected,proposed)})</p> :
          <p className="text-slate-600">As taxas de correção aparecem após a aprovação de fotos com sugestão original.</p>}
        <p className="text-slate-600">{t.manual} aprovadas sem sugestão original.</p>
      </div>
    </div>}
  </section>;
}

function ReviewScreen({id,admin,active,onClose,hasNext,onDone}) {
  const [view,setView]=useState(null);
  const [issue,setIssue]=useState('');
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const request=useRef(null);
  useEffect(()=>{
    const controller=new AbortController();
    request.current=controller;
    let url;
    async function open() {
      const {photo,blob}=await verifiedPhoto(supabase,id,controller.signal);
      const suggestion=admin ? await assistedDraft(blob,photo,active) : null;
      controller.signal.throwIfAborted();
      url=URL.createObjectURL(blob);
      setView({photo,src:url,activeSuggestion:suggestion});
    }
    open().catch(()=>{if (!controller.signal.aborted) setView({error:true});});
    return ()=>{controller.abort(); if (url) URL.revokeObjectURL(url);};
  },[id,admin,active]);
  async function save(action,annotation,reason,next) {
    if (lock.current) return;
    lock.current=true;
    const signal=request.current.signal;
    setBusy(true); setIssue('');
    try {
      const {data,error}=await supabase.rpc('training_save',{
        p_id:id,p_revision:view.photo.revision,p_action:action,p_annotation:annotation,p_reason:reason,
      }).abortSignal(signal);
      if (error || data!==true) throw Error();
      if (!signal.aborted) onDone(action,next);
    } catch {
      if (!signal.aborted) setIssue('Não foi possível confirmar a gravação. Verifique os códigos, a conexão e se outra pessoa já atualizou a revisão. O desenho permanece nesta tela.');
    } finally {
      lock.current=false;
      if (!signal.aborted) setBusy(false);
    }
  }
  if (!view) return <p role="status">Conferindo o arquivo de pesquisa…</p>;
  if (view.error) return <><p role="alert" className={warn}>Não foi possível confirmar a foto ou o acesso. Atualize a fila para tentar novamente.</p><button className={secondary} onClick={onClose}>Voltar à fila</button></>;
  return <TrainingReview key={id+':'+view.photo.revision} {...view} admin={admin} onClose={onClose}
    busy={busy} error={issue} onSave={save} hasNext={hasNext} />;
}

export default function TrainingCenter({admin=false,onBack,exitError}) {
  const [rev,setRev]=useState(0);
  const [view,setView]=useState(null);
  const [id,setId]=useState('');
  const [models,setModels]=useState(false);
  const [page,setPage]=useState(1);
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState('all');
  const [message,setMessage]=useState('');
  const refresh=()=>setRev(v=>v+1);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    async function load() {
      const [rows,versions]=await Promise.all([fetchQueue(supabase,signal),
        admin ? supabase.rpc('training_versions').abortSignal(signal) : Promise.resolve({data:[]})]);
      if (versions.error || !Array.isArray(versions.data)) throw Error();
      if (!signal.aborted) setView({rev,rows,active:versions.data.find(v=>v.active && v.current)});
    }
    load().catch(()=>{if (!signal.aborted) setView({rev,error:true});});
    return ()=>controller.abort();
  },[admin,rev]);
  const list=useMemo(()=>selectRows(view?.rows||[],admin,filter,query),[view,query,admin,filter]);
  const pages=Math.max(1,Math.ceil(list.length/pageSize));
  const current=Math.min(page,pages), start=(current-1)*pageSize;
  const at=list.findIndex(r=>r.id===id);
  const next=[...list.slice(at+1),...list.slice(0,Math.max(0,at))].find(r=>r.id!==id && actionable(r,admin));
  const open=code=>{setMessage('');setId(code);focusTop();};
  function close(){setId('');setMessage('');refresh();focusTop();}
  function done(action,advance) {
    const labels={review:'Leitura salva.',resolve:'Consenso enviado para confirmação.',approve:'Contorno aprovado.',exclude:'Foto retirada do lote.',reopen:'Revisão reaberta.'};
    setMessage(id+' · '+labels[action]);setId(advance && next ? next.id : '');refresh();focusTop();
  }
  const filters={all:'Todas as fotos',mine:'Minha vez de revisar',...phases,...(admin ? {draft:'Com sugestão original',manual:'Sem sugestão original'}:{})};
  const loading=<p role="status" className="p-4">Carregando a Central…</p>;
  return <section className="mx-auto max-w-7xl space-y-5 px-4 py-6 text-slate-900 sm:px-6" aria-label="Central de Treinamento da IA">
    {!models && !id && <header className="flex flex-wrap items-center justify-between gap-3">
      <div><button className="mb-2 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-indigo-800 underline" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />{admin?'Painel da equipe':'Sair da conta'}</button>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Central de Treinamento da IA</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">{admin?'Revise as bordas da lesão e encaminhe cada foto para uma segunda leitura independente.':'Faça sua própria marcação antes de comparar os desenhos. As primeiras leituras ficam ocultas.'}</p></div>
      {admin && <button className={primary} onClick={()=>{setModels(true);setMessage('');focusTop();}}><FlaskConical size={18} aria-hidden="true" />Treinar e comparar versões</button>}
    </header>}
    {exitError && <p role="alert" className={warn}>{exitError}</p>}
    {message && <p role="status" className={notice}>{message}</p>}
    <Suspense fallback={loading}>
      {models && admin ? <TrainingModels client={supabase} onRefresh={refresh} onBack={()=>{setModels(false);refresh();focusTop();}} /> :
        view?.rev!==rev ? loading : view.error ? <div className={warn} role="alert">Não foi possível conferir a fila de pesquisa.
          <button className={secondary+' ml-2'} onClick={close}>Tentar novamente</button></div> :
          id ? <ReviewScreen key={id} id={id} admin={admin} active={view.active} hasNext={Boolean(next)} onClose={close} onDone={done}/> : <>
            <Overview rows={view.rows} admin={admin} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold">Fila de revisão</h2>
              {next && <button className={primary} onClick={()=>open(next.id)}>Revisar próxima foto <ArrowRight size={17} aria-hidden="true"/></button>}
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="relative min-w-0 flex-1 basis-48"><Search aria-hidden="true" className="absolute left-3 top-3 text-slate-500" size={19} />
                <input type="search" value={query} maxLength={9} onChange={e=>{setQuery(e.target.value);setPage(1);}} aria-label="Buscar código da foto" placeholder="Buscar código da foto" className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-2" /></label>
              <select aria-label="Filtrar fila" className="min-h-11 max-w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" value={filter} onChange={e=>{setFilter(e.target.value);setPage(1);}}>
                {Object.entries(filters).filter(([k])=>admin||!['pending','excluded'].includes(k)).map(([k,s])=><option value={k} key={k}>{s}</option>)}
              </select>
              <button className={secondary} onClick={close}><RefreshCw size={16} aria-hidden="true" />Atualizar</button>
            </div>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between gap-2 bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-700">
                <span>{list.length} {list.length===1?'resultado':'resultados'}</span>
                <span>{admin ? 'Acervo restrito à pesquisa' : 'Segunda leitura'}</span>
              </div>
              {list.length===0 && <p className="p-6 text-center text-slate-600">Nenhuma foto disponível nesta seleção.</p>}
              <ul className="divide-y divide-slate-200">{list.slice(start,start+pageSize).map(row=><li key={row.id}>
                <button className="grid w-full grid-cols-[1fr_auto] items-center gap-2 px-4 py-3 text-left hover:bg-indigo-50 focus-visible:bg-indigo-50 sm:grid-cols-[1fr_1.5fr_1fr_auto]" onClick={()=>open(row.id)}>
                  <span className="font-mono font-semibold">{row.id}</span>
                  <span className="col-start-1 text-sm sm:col-start-auto">{phase(row)}</span>
                  <span className="col-span-2 text-xs text-slate-600 sm:col-span-1">{admin ? (row.proposed?'Com sugestão original':'Marcação manual') : row.reviewed?'Leitura registrada':'Leitura independente'}</span>
                  <span className="col-start-2 row-start-1 inline-flex items-center gap-1 text-sm font-semibold text-indigo-800 sm:col-start-auto sm:row-start-auto">{actionable(row,admin)?'Revisar':'Consultar'}<ChevronRight size={17} aria-hidden="true" /></span>
                </button>
              </li>)}</ul>
            </div>
            <nav aria-label="Páginas da fila" className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button className={secondary} disabled={current===1} onClick={()=>setPage(current-1)}>Anterior</button>
              <span>Página {current} de {pages}</span><button className={secondary} disabled={current===pages} onClick={()=>setPage(current+1)}>Próxima</button>
            </nav>
            <p className="text-sm text-slate-600">Apenas para pesquisa. As leituras e os modelos desta área não alteram os resultados exibidos aos pacientes.</p>
          </>}
    </Suspense>
  </section>;
}
