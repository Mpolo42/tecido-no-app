import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, History, RotateCcw, XCircle } from 'lucide-react';
import TrainingEditor from './TrainingEditor';
import { draftIssue } from '../lib/trainingEditor.js';

const primary = 'inline-flex items-center justify-center gap-2 min-h-11 py-2 px-4 rounded-xl text-sm font-semibold bg-indigo-700 hover:bg-indigo-800 text-white disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'inline-flex items-center justify-center gap-2 min-h-11 py-2 px-3 rounded-xl text-sm font-semibold border border-slate-300 text-slate-800 bg-white hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed';
const control = 'block w-full min-w-0 min-h-11 rounded-lg border border-slate-300 bg-white p-2 mt-1 font-normal text-sm disabled:bg-slate-50 disabled:text-slate-700';
const icon = { size: 17, 'aria-hidden': true };
const reasons = {quality:'Qualidade insuficiente',unclear:'Borda indefinida',duplicate:'Foto duplicada',privacy:'Identificação visível',other:'Outro motivo'};
const events = {review:'Leitura',resolve:'Consenso proposto',approve:'Consenso aprovado',exclude:'Retirada do lote',reopen:'Reabertura'};
const sets = {treino:'Treino',validacao:'Validação',teste:'Teste reservado'};
const codes = [['patient','Pessoa','P'],['lesion','Lesão','L'],['visit','Visita','V']];
const dateText = date => date ? date.split('-').reverse().join('/') : 'Sem data';
const empty = {points:[],patient:null,lesion:null,visit:null,date:null,split:null,grade:null};
const summary = a => [a.patient, a.lesion, a.visit, dateText(a.date), sets[a.split],
  a.grade != null && 'Wagner '+a.grade, a.points.length+' pontos'].filter(Boolean).join(' · ');

function metadataIssue(draft, complete) {
  for (const [key,name,prefix] of codes) {
    if ((complete || draft[key]) && !new RegExp('^'+prefix+'[0-9]{4,8}$').test(draft[key])) {
      return 'Em “'+name+'”, use a letra '+prefix+' seguida de 4 a 8 algarismos.';
    }
  }
  if (complete && !draft.date) return 'Confirme a data da captura antes do consenso.';
  if (draft.date) {
    const day = new Date(draft.date);
    if (!Number.isFinite(day.valueOf()) || draft.date !== day.toISOString().slice(0,10)
        || draft.date < '1900-01-01' || draft.date > new Date().toISOString().slice(0,10)) {
      return 'Confira a data da foto. Use um dia válido até hoje.';
    }
  }
  if ((complete || draft.split != null) && !Object.hasOwn(sets,draft.split)) return 'Escolha o conjunto reservado para essa pessoa.';
  if (draft.grade != null && (!Number.isInteger(draft.grade) || draft.grade < 0 || draft.grade > 5)) return 'Confira o grau de Wagner.';
  return '';
}

function Audit({ entries, src, photo }) {
  if (!entries.length) return null;
  return <details className="rounded-xl border border-slate-200 bg-white p-4">
    <summary className="cursor-pointer py-1 font-semibold text-slate-900">
      <History className="mx-1 inline" {...icon} /> Histórico de alterações ({entries.length})
    </summary>
    <ol className="mt-3 divide-y divide-slate-200">
      {[...entries].reverse().map(e => <li key={e.revision} className="py-3 text-sm">
        <p className="font-semibold">{events[e.action]} · {e.reviewer} · versão {e.revision}</p>
        <p className="text-xs text-slate-600">Ciclo {e.cycle} · {new Date(e.at).toLocaleString('pt-BR')}</p>
        {e.reason && <p>{reasons[e.reason]}</p>}
        {e.annotation && <details>
          <summary className="cursor-pointer py-2 text-indigo-800">Ver contorno e dados desta versão</summary>
          <Outline src={src} annotation={e.annotation} photo={photo} />
        </details>}
      </li>)}
    </ol>
  </details>;
}

function Outline({ src, annotation, photo }) {
  return <figure className="mt-2 space-y-2">
    <svg role="img" aria-label="Foto com contorno registrado" viewBox={'0 0 '+photo.width+' '+photo.height}
      className="mx-auto max-h-56 w-full rounded-lg bg-slate-950">
      <image href={src} width={photo.width} height={photo.height} />
      {['#0f172a','#5efce8'].map((stroke,i) => <polygon key={stroke} fill="none"
        points={annotation.points.map(p=>p.x+','+p.y).join(' ')}
        stroke={stroke} strokeWidth={i ? 2 : 4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
    <figcaption className="text-sm text-slate-700">{summary(annotation)}</figcaption>
  </figure>;
}

export default function TrainingReview({photo,src,admin,activeSuggestion,onSave,onClose,busy,error,hasNext}) {
  const first = admin && photo.canReview && photo.status === 'pending';
  const blind = photo.canReview && !first;
  const allowed = photo.canReview || photo.canResolve;
  const history = blind ? [] : photo.history || [];
  const readings = history.filter(h => h.cycle === photo.cycle && h.action === 'review' && h.annotation);
  const initial = (!blind && photo.annotation) || empty;
  const [draft,setDraft] = useState(initial);
  const [loaded,setLoaded] = useState(0);
  const [useActive,setUseActive] = useState(false);
  const [confirmed,setConfirmed] = useState(false);
  const [gradeConfirmed,setGradeConfirmed] = useState(false);
  const [reason,setReason] = useState('');
  const [pending,setPending] = useState('');
  const [warning,setWarning] = useState('');
  const guard = useRef(false);
  const panel = useRef(null);
  const hasActive = first && Boolean(activeSuggestion?.points?.length);
  const suggestion = first ? (useActive && hasActive ? activeSuggestion.points : photo.suggestion) : null;
  const dirty = draft !== initial;
  const approve = photo.canApprove && !dirty;
  const action = approve ? 'approve' : photo.canResolve ? 'resolve' : 'review';
  const title = first ? 'Primeira leitura' : blind ? 'Leitura independente' :
    photo.status === 'approved' ? 'Contorno aprovado' : photo.status === 'excluded' ? 'Fora do lote' :
    photo.canResolve ? 'Conferência das leituras' : 'Aguardando revisão';
  function edit(key,value) {
    setDraft(previous => ({...previous,[key]:value}));
    setConfirmed(false);
    if (key === 'grade') setGradeConfirmed(false);
    setWarning('');
    setPending('');
  }
  function load(entry) {
    setDraft(entry ? entry.annotation : initial);
    setLoaded(n=>n+1);
    setConfirmed(false);
    setGradeConfirmed(false);
    setWarning('');
    setPending('');
    panel.current?.scrollIntoView({block:'nearest'});
  }
  function ask(type) {
    if (busy) return;
    setWarning('');
    setPending(type);
    setReason('');
  }
  async function save(type,next=false) {
    if (busy || guard.current) return;
    if (type==='exclude' && (!photo.canExclude || !Object.hasOwn(reasons,reason))) return setWarning('Indique o motivo da retirada.');
    if (type==='reopen' && !photo.canReopen) return;
    if (type!=='exclude' && type!=='reopen') {
      if (!allowed || type!==action) return;
      const issue = draftIssue(draft.points, photo.width, photo.height) || metadataIssue(draft, photo.canResolve);
      if (issue) return setWarning(issue);
      if (draft.grade != null && !gradeConfirmed) return setWarning('Confirme a avaliação clínica do grau de Wagner ou deixe o campo em branco.');
      if (!confirmed) return setWarning('Confira o contorno e confirme a leitura antes de salvar.');
    }
    guard.current = true;
    setWarning('');
    try {
      await onSave(type, ['review','resolve'].includes(type) ? draft : null, type === 'exclude' ? reason : null, next);
    } catch {
      setWarning('Não foi possível registrar a operação. O desenho continua disponível nesta tela.');
    } finally {
      guard.current = false;
    }
  }
  return <article className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">{title} · Ciclo {photo.cycle}</p>
        <h2 className="mt-1 text-xl font-bold text-slate-950">Foto {photo.id}</h2>
      </div>
      <button type="button" className={secondary} disabled={busy} onClick={() => dirty ? ask('close') : onClose()}>
        <ArrowLeft {...icon} />Voltar à fila
      </button>
    </header>
    {pending==='close' && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
      <p>As alterações desta leitura serão perdidas.</p>
      <button type="button" className={secondary} onClick={() => ask('')}>Continuar editando</button>
      <button type="button" className={secondary} onClick={() => onClose()}>Sair sem salvar</button>
    </div>}
    {blind && <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950">Faça sua própria marcação antes de comparar as duas leituras. Deixe em branco os dados que ainda não puder confirmar.</p>}
    {photo.canResolve && readings.length===2 && <details className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
      <summary className="cursor-pointer py-1 font-semibold text-indigo-950">Comparar as duas leituras</summary>
      <p className="mt-2 text-sm">Uma leitura carregada substitui o desenho e os dados em edição. As versões anteriores continuam no histórico.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {readings.map((entry,i) => <div key={entry.revision} className="rounded-lg bg-white p-3">
          <h3 className="font-bold">{i+1}ª leitura · {entry.reviewer}</h3>
          <Outline src={src} annotation={entry.annotation} photo={photo} />
          <button type="button" className={secondary+' mt-2'} disabled={busy} onClick={()=>load(entry)}>Carregar {i+1}ª leitura</button>
        </div>)}
      </div>
    </details>}
    <div ref={panel} className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="min-w-0 space-y-3">
        {hasActive && <label className="block text-sm font-medium text-slate-700">Sugestão para a primeira leitura
          <select value={useActive ? 'active':'original'} disabled={busy} className={control}
            onChange={e=>setUseActive(e.target.value==='active')}>
            <option value="original">Modelo de referência{photo.suggestion?.length ? '' : ' · sem sugestão'}</option>
            <option value="active">Versão {activeSuggestion.id} da Central</option>
          </select>
          <span className="mt-1 block font-normal">Trocar a versão preserva o desenho. Selecione “Usar sugestão” para substituí-lo.</span>
        </label>}
        <TrainingEditor key={loaded} src={src} width={photo.width} height={photo.height} points={draft.points}
          onChange={points=>edit('points',points)} suggestion={suggestion} disabled={busy} readOnly={!allowed} />
      </div>
      <aside className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        {allowed ? <>
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <legend className="text-base font-bold text-slate-950">Dados da pesquisa</legend>
            <p className="text-slate-600">Use os códigos da pesquisa, sem nomes ou prontuários. {photo.canResolve
              ? 'Confirme os três códigos, a data e o conjunto no consenso.'
              : 'Preencha apenas o que puder confirmar.'}</p>
            <div className="grid grid-cols-3 gap-2">
              {codes.map(([key,name,prefix]) => <label key={key} className="min-w-0 font-medium">{name}
                <input autoComplete="off" spellCheck={false} placeholder={prefix+'0001'} maxLength={9} className={control}
                  value={draft[key] || ''} onChange={e=>edit(key,e.target.value.trim().toUpperCase() || null)} />
              </label>)}
            </div>
            <label className="block font-medium">Data da foto
              <input type="date" min="1900-01-01" max={new Date().toISOString().slice(0,10)} value={draft.date || ''}
                className={control} onChange={e=>edit('date',e.target.value || null)} />
            </label>
            {photo.captured_on && <p className="text-slate-600">Data no arquivo · {dateText(photo.captured_on)}. Confira no registro antes de preencher.</p>}
            <label className="block font-medium">Conjunto da pessoa
              <select className={control} value={draft.split || ''} onChange={e=>edit('split',e.target.value || null)}>
                <option value="">A confirmar</option>
                {Object.entries(sets).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <p className="text-slate-600">Mantenha todas as fotos da mesma pessoa em um único conjunto.</p>
            <label className="block font-medium">Grau de Wagner (opcional)
              <select className={control} value={draft.grade ?? ''} onChange={e=>edit('grade',e.target.value==='' ? null : Number(e.target.value))}>
                <option value="">Não informado</option>
                {[0,1,2,3,4,5].map(n=><option value={n} key={n}>Grau {n}</option>)}
              </select>
            </label>
            {draft.grade!=null && <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-amber-950">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-indigo-700" checked={gradeConfirmed}
                onChange={e=>{setGradeConfirmed(e.target.checked);setWarning('');}} />
              Confirmei o grau em uma avaliação clínica documentada.
            </label>}
          </fieldset>
          <div className="space-y-2 border-t border-slate-200 pt-3">
            {photo.canResolve && <p className="text-indigo-950">{approve ? 'Aprovar confirma a proposta da outra pessoa. Se fizer ajustes, a nova versão precisará de outra aprovação.' :
              'A outra pessoa deverá aprovar esta proposta de consenso.'}</p>}
            {dirty && <button type="button" disabled={busy} className="min-h-10 font-semibold text-indigo-800 underline" onClick={()=>load(null)}>
              Restaurar versão inicial
            </button>}
            <label className="flex items-start gap-2 font-medium"><input type="checkbox" checked={confirmed}
              disabled={busy} className="mt-0.5 size-5 shrink-0 accent-indigo-700"
              onChange={e=>{setConfirmed(e.target.checked);setWarning('');}} />
              {blind ? 'Fiz esta leitura de forma independente e conferi a borda.' :
                photo.canResolve ? 'Comparei as leituras e conferi a borda e os dados do consenso.' : 'Conferi a borda da região e os dados informados.'}
            </label>
            <button type="button" className={primary+' w-full'} disabled={busy || Boolean(pending)} onClick={()=>save(action)}>
              <Check {...icon} />{approve ? 'Aprovar consenso' : photo.canResolve ? 'Salvar consenso' : 'Salvar leitura'}
            </button>
            {hasNext && <button type="button" className={secondary+' w-full'} disabled={busy || Boolean(pending)} onClick={()=>save(action,true)}>
              {approve ? 'Aprovar e avançar' : 'Salvar e avançar'}<ArrowRight {...icon} />
            </button>}
          </div>
        </> : <>
          {photo.annotation && <p className="font-semibold">{summary(photo.annotation)}</p>}
          {photo.reason && <p>Motivo da retirada · {reasons[photo.reason]}</p>}
          {photo.status==='second' && <p>Aguardando uma segunda leitura independente por outra pessoa autorizada.</p>}
          {photo.status==='approved' && <p>O consenso foi aprovado. A foto está disponível para o conjunto designado.</p>}
        </>}
        {(photo.canExclude || photo.canReopen) && <div className="space-y-2 border-t border-slate-200 pt-3">
          {!['exclude','reopen'].includes(pending) ? <div className="flex flex-wrap gap-2">
            {photo.canExclude && <button type="button" className={secondary} disabled={busy} onClick={()=>ask('exclude')}>
              <XCircle {...icon} />Retirar do lote
            </button>}
            {photo.canReopen && <button type="button" className={secondary} disabled={busy} onClick={()=>ask('reopen')}>
              <RotateCcw {...icon} />Reabrir revisão
            </button>}
          </div> : <div className="space-y-3 rounded-lg bg-amber-50 p-3 text-amber-950">
            {pending==='exclude' ? <label className="block font-medium">Motivo da retirada
              <select disabled={busy} value={reason} onChange={e=>{setReason(e.target.value);setWarning('');}} className={control}>
                <option value="">Escolha o motivo</option>
                {Object.entries(reasons).map(([value,label])=><option value={value} key={value}>{label}</option>)}
              </select>
            </label> : <p>A foto voltará à primeira leitura e ficará fora dos novos lotes até nova aprovação.</p>}
            <p>Você perderá as mudanças ainda não salvas. O histórico será preservado.</p>
            <div className="flex flex-wrap gap-1">
              <button type="button" disabled={busy} className={secondary} onClick={()=>ask('')}>Cancelar</button>
              <button type="button" disabled={busy} className={primary} onClick={()=>save(pending)}>
                {pending==='exclude' ? 'Confirmar retirada' : 'Confirmar reabertura'}
              </button>
            </div>
          </div>}
        </div>}
        {(warning || error) && <p role="alert" className="rounded-lg bg-rose-50 p-3 font-semibold text-rose-900">{warning || error}</p>}
        {busy && <p role="status" className="font-semibold text-indigo-900">Registrando alteração…</p>}
      </aside>
    </div>
    <Audit entries={history} src={src} photo={photo} />
  </article>;
}
