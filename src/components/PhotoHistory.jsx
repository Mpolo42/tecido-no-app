import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ImageIcon, RefreshCw, Ruler } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { validatePhoto } from '../lib/validation';
import { encodePhoto } from '../lib/intake';
import { portalRequest } from '../lib/portal';
import { reviewIndex, requestReview, saveReview, groupByVisit, comparisonMode } from '../lib/photoReviews';
import { trend } from '../lib/woundTrend';
import { ManageAccess } from './PortalAccess';
import { latestSeries } from '../lib/automaticSeries';
import AutomaticComparison from './AutomaticComparison';
import CameraButton from './CameraButton';
import PhotoGuide from './PhotoGuide';

const CaptureCheck = lazy(() => import('./CaptureCheck'));
const WoundMeasure = lazy(() => import('./WoundMeasure'));

const primary = 'inline-flex justify-center items-center gap-2 min-h-11 rounded-xl px-4 py-3 font-bold bg-indigo-700 hover:bg-indigo-800 text-white disabled:opacity-50';
const secondary = 'inline-flex justify-center items-center gap-2 min-h-11 rounded-xl px-3 py-2 font-semibold border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const titles = { insufficient: 'Aguardando medições', increasing: 'Área aparente em aumento', decreasing: 'Área aparente em redução', stable: 'Pequena variação de área', uncertain: 'Tendência inconclusiva' };
const formatDay = day => day ? day.split('-').reverse().join('/') : 'Data a confirmar';
const areaText = area => area < 0.01 ? '< 0,01 cm²' : area.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' cm²';
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function Evolution({ photos, staff }) {
  const series = useMemo(() => latestSeries(photos), [photos]);
  const mode = comparisonMode(series,staff);
  const hasOriginal = photos.some(photo => photo.original && !photo.captured_on);
  return <>
    {hasOriginal && <p className="rounded-xl bg-amber-50 p-3 text-amber-950">A foto inicial está sem data. Abra essa foto em “Ver foto” e confirme quando foi tirada para incluí-la.</p>}
    {mode==='measured' ? <ManualEvolution photos={photos} /> : mode==='pending' ?
      <section className="space-y-2 rounded-xl bg-indigo-50 p-4">
        <h3 className="font-bold text-lg">Revisão sem escala física</h3>
        <p>Uma das três fotos foi revisada sem medida em cm². {staff ? 'Confira e salve o contorno em cada uma das três fotos para tentar o alinhamento visual.' : 'A equipe pode comparar os contornos após revisar as três fotos. Consulte a equipe para saber o resultado.'}</p>
      </section> :
      <AutomaticComparison key={mode+series.map(photo => photo.id).join(',')} series={series} useReviews={mode==='reviewed'} />}
    <PhotoGuide />
  </>;
}

function ManualEvolution({ photos }) {
  const result = useMemo(() => {
    const measured = photos.filter(item => item.captured_on && item.area_cm2 != null);
    const dates = [...new Set(measured.map(item => item.captured_on))].slice(0, 30);
    const rows = measured.filter(item => dates.includes(item.captured_on));
    if (rows.length > 500) return null;
    return trend(rows.map(item => ({ date: item.captured_on, area: Number(item.area_cm2) })));
  }, [photos]);
  if (!result) return <p>Há muitas medições no período. Consulte o histórico com a equipe.</p>;
  const pending = photos.some(item => !item.area_cm2 && (!item.captured_on || item.captured_on >= result.endDate));
  return <section className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2">
    <p className="text-sm text-indigo-800 font-semibold">Medições da equipe · {result.count} {result.count === 1 ? 'data medida' : 'datas medidas'}</p>
    <h3 className="text-xl font-bold text-slate-950">{titles[result.status]}</h3>
      <div className="grid grid-cols-2 gap-3 py-1">
        {[[result.startDate, result.firstAreaCm2],[result.endDate,result.lastAreaCm2]].map(([day, area]) =>
          <div key={day} className="rounded-xl bg-white p-3 border border-slate-200">
            <p className="text-sm text-slate-600">{formatDay(day)}</p>
            <strong className="text-lg sm:text-2xl tabular-nums">{areaText(area)}</strong>
          </div>)}
      </div>
      <p>{result.message}</p>
      {pending && <p className="font-semibold text-amber-900">Há fotos recentes ou sem data que ainda não entraram na análise.</p>}
      {result.status === 'increasing' && <p className="font-bold text-rose-800">O aumento pode indicar piora. Procure a equipe hoje.</p>}
      <details className="text-sm"><summary className="cursor-pointer py-2 font-semibold text-indigo-800">Como é feita a comparação?</summary>
        O cálculo usa até as 30 datas medidas mais recentes da mesma lesão, com a mediana de cada dia. Uma regressão de Theil–Sen estima a tendência e verifica se ela muda ao retirar uma data. Se houver muita variação, o resultado fica inconclusivo. Os limites do modelo são experimentais, sem validação clínica.
      </details>
    <p className="text-sm text-slate-700">A área pode diminuir mesmo quando há complicações. Uma foto não avalia a profundidade, a circulação ou a presença de infecção. Não espere a próxima foto para procurar atendimento.</p>
  </section>;
}

function Upload({ id, previousId, done, cancel }) {
  const filePicker = useRef(null);
  const consent = useRef(null);
  const [file, setFile] = useState(null);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = useMemo(() => file && !validatePhoto(file) ? file : null, [file]);
  async function submit(event) {
    event.preventDefault();
    if (!preview || busy) return;
    setBusy(true); setError('');
    try {
      const photo = await encodePhoto(file);
      await portalRequest({ action: 'upload', id, date, photo });
      done('Foto registrada. A equipe poderá revisá-la e medir a área.');
    } catch (err) { setError(err instanceof DOMException ? 'Não foi possível ler a imagem. Escolha outra foto.' : err.message); }
    finally { setBusy(false); }
  }
  return <form className="space-y-4" onSubmit={submit}>
    <h3 className="text-xl font-bold">Adicionar foto</h3>
    <p>Centralize a mesma ferida e deixe a pele ao redor visível. O marcador de 2 cm é opcional. Não toque na lesão nem retire curativos para fotografar.</p>
    <PhotoGuide />
    <label className="block font-semibold">Data da foto<input type="date" min="1900-01-01" max={today()} required disabled={busy} value={date} onChange={e => { setDate(e.target.value); if (consent.current) consent.current.checked = false; }} className="block w-full min-w-0 border-2 border-slate-300 rounded-xl mt-1 px-3 py-3" /></label>
    <CameraButton disabled={busy} previousId={previousId} onCapture={next => {
      if (filePicker.current) filePicker.current.value = '';
      if (consent.current) consent.current.checked = false;
      setFile(next); setDate(today()); setError(validatePhoto(next) || '');
    }} />
    <label className="block font-semibold">Ou selecione uma foto do aparelho
      <input ref={filePicker} type="file" required={!preview} disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={e => {
        if (consent.current) consent.current.checked = false;
        const next = e.target.files?.[0]; setFile(next); setError(validatePhoto(next) || '');
      }} className="block mt-1 py-3 w-full text-sm file:rounded-lg file:bg-indigo-50 file:text-indigo-900 file:p-3 file:mr-2" />
    </label>
    <p className="text-sm text-slate-600">JPG, PNG ou WebP de até 3 MB. Evite rostos, nomes e documentos.</p>
    {preview && <><LocalPreview file={preview} /><Suspense fallback={<p>Preparando a verificação…</p>}><CaptureCheck file={preview} /></Suspense><p className="text-sm text-slate-700">Confira a prévia e a data antes de salvar. Para refazer a foto, abra a câmera novamente.</p></>}
    <label className="flex gap-3 items-start"><input ref={consent} type="checkbox" required disabled={busy} className="mt-1 size-5 shrink-0" />Confirmo a data e o envio desta foto da mesma ferida para acompanhamento pela equipe.</label>
    {error && <p role="alert" className="text-rose-800">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <button disabled={busy || !preview} className={primary}>{busy ? 'Enviando…' : 'Salvar foto'}</button>
      <button type="button" className={secondary} disabled={busy} onClick={cancel}>Cancelar</button>
    </div>
  </form>;
}

function LocalPreview({ file }) {
  const preview = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    preview.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={preview} className="mx-auto rounded-xl max-h-64" alt="Prévia da foto selecionada" />;
}

function InitialDate({ photo, done }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const max = [today(), new Date(photo.created_at).toISOString().slice(0, 10)].sort()[0];
  async function confirmDate(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const date = new FormData(event.currentTarget).get('capture');
      const { data, error } = await supabase.rpc('confirm_initial_photo_date', { p_photo_id: photo.id, p_date: date });
      if (error || !data) throw new Error();
      done('Data confirmada. O histórico foi atualizado.');
    } catch { setError('Não foi possível confirmar a data. Atualize o histórico e confira se a data já foi informada.'); }
    finally { setBusy(false); }
  }
  return <form className="rounded-xl bg-slate-50 p-4 space-y-3" onSubmit={confirmDate}>
    <label className="font-semibold block">Quando a foto inicial foi tirada?
      <input className="w-full bg-white rounded-lg p-3 mt-2 border border-slate-300" type="date" name="capture" required min="1900-01-01" max={max} />
    </label>
    <p className="text-sm">Confirme apenas se tiver certeza da data e de que é a mesma lesão. Depois de salvar, só a equipe poderá corrigir a data.</p>
    {error && <p role="alert" className="text-rose-800">{error}</p>}
    <button disabled={busy} className={primary}>Confirmar data</button>
  </form>;
}

function Viewer({ photo, staff, done, cancel, enabled }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const [measure, setMeasure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true, url;
    portalRequest({ action: 'view', photoId: photo.id }).then(blob => {
      if (active) { url = URL.createObjectURL(blob); setSrc(url); }
    }).catch(() => { if (active) setError('Imagem indisponível. Verifique a autorização e tente novamente.'); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [photo.id]);
  async function ask() {
    if (busy || photo.requested) return;
    setBusy(true); setError('');
    try {
      await requestReview(supabase,photo.id);
      done('Revisão solicitada. A equipe verá seu pedido no painel. Não há atendimento de urgência pelo site.');
    } catch { setError('Não foi possível solicitar revisão. Atualize o histórico e tente novamente.'); }
    finally { setBusy(false); }
  }
  async function save({date, area, review}) {
    setBusy(true);
    try {
      if (enabled && review) {
        await saveReview(supabase,photo.id,{date,area,review});
        done(area == null ? 'Contorno revisado e salvo sem medida física.' : 'Medição salva. A comparação foi atualizada.');
        return;
      }
      const { data, error } = await supabase.from('patient_photos')
        .update({ captured_on: date, area_cm2: area }).eq('id', photo.id).select('id').single();
      if (error || !data) throw new Error('Não foi possível salvar a medida. Confira a autorização.');
      done(area === null ? 'Medição retirada da análise.' : 'Medição salva. A comparação foi atualizada.');
    } finally { setBusy(false); }
  }
  if (measure) return <Suspense fallback={<p role="status">Abrindo ferramenta de medição…</p>}><WoundMeasure src={src} initialDate={photo.captured_on} initialArea={photo.area_cm2}
    reviewEnabled={enabled} initialReview={photo.review} initialVisit={photo.review?.visit} onSave={save} onCancel={() => setMeasure(false)} busy={busy} /></Suspense>;
  return <div className="space-y-4">
    <h3 className="text-xl font-bold">{formatDay(photo.captured_on)}</h3>
    {src ? <img src={src} alt="Foto da lesão selecionada para acompanhamento" className="mx-auto max-h-[55vh] rounded-xl" /> : !error && <p role="status">Abrindo foto…</p>}
    {error && <p role="alert" className="text-rose-800">{error}</p>}
    {photo.requested && <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-950">Revisão solicitada à equipe.</p>}
    {enabled && !staff && !photo.requested && <>
      <button type="button" disabled={busy} className={secondary} onClick={ask}>Solicitar revisão</button>
      <p className="text-sm">O pedido ficará no painel da equipe. Não use esse botão para urgências.</p>
    </>}
    {src && photo.original && !photo.captured_on && <InitialDate photo={photo} done={done} />}
    <div className="flex gap-3 flex-wrap">
      {src && staff && enabled && <button disabled={busy} onClick={() => setMeasure(true)} className={primary}><Ruler size={18} aria-hidden="true" />{photo.area_cm2 ? 'Refazer medição' : photo.reviewed ? 'Rever contorno' : 'Revisar contorno ou medir'}</button>}
      <button disabled={busy} onClick={cancel} className={secondary}>Voltar ao histórico</button>
    </div>
    {photo.area_cm2 && staff && enabled && !photo.reviewed && <button disabled={busy} className="text-rose-800 underline min-h-11" onClick={() => save({date: photo.captured_on, area: null}).catch(err => setError(err.message))}>Retirar medição da comparação</button>}
  </div>;
}

export default function PhotoHistory({ id, staff = false }) {
  const [result, setResult] = useState(null);
  const [mode, setMode] = useState(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [limit, setLimit] = useState(10);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function load() {
      const rows = [];
      while (active) {
        const { data, error } = await supabase.from('patient_photos')
          .select('id,original,captured_on,created_at,area_cm2').eq('patient_id', id)
          .order('captured_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).order('id')
          .range(rows.length, rows.length + 499).abortSignal(controller.signal);
        if (error || !data) throw new Error();
        rows.push(...data);
        if (data.length < 500) break;
      }
      const index = await reviewIndex(supabase,id,controller.signal,staff).catch(() => null);
      if (active) setResult({ photos: rows.map(row=>({...row,...index?.get(row.id)})), enabled:index!==null, revision });
    }
    load().catch(() => { if (active) setResult({ error: true, revision }); });
    return () => { active = false; controller.abort(); };
  }, [id, revision, staff]);
  function change(next) { setMode(next); setNotice(''); }
  function done(message) { setMode(null); setNotice(message); setRevision(v => v + 1); }
  const photos = result?.photos;
  const groups = useMemo(()=>groupByVisit(photos || []),[photos]);
  const pending = photos?.filter(photo => photo.requested) ?? [];
  return <div className="space-y-5">
    {staff && !mode && <ManageAccess id={id} />}
    {mode === 'upload' ? <Upload id={id} previousId={photos?.[0]?.id} done={done} cancel={() => change(null)} /> :
      mode ? <Viewer photo={mode} staff={staff} enabled={result?.enabled} done={done} cancel={() => change(null)} /> : <>
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <h2 className="font-extrabold text-xl">Histórico de fotos</h2>
          <div className="flex gap-2">
            <button aria-label="Atualizar fotos" className={secondary} onClick={() => done('')}><RefreshCw aria-hidden="true" size={18} /></button>
            <button onClick={() => change('upload')} className={primary}><Camera aria-hidden="true" size={18} />Adicionar foto</button>
          </div>
        </div>
        {notice && <p role="status" className="rounded-xl p-3 bg-indigo-50 text-indigo-900">{notice}</p>}
        {result?.revision !== revision ? <p role="status">Carregando histórico…</p> : result.error ?
          <p role="alert" className="text-rose-800">Não foi possível abrir o histórico. Tente atualizar as fotos.</p> : <>
          {!result.enabled && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">A revisão de contornos está indisponível. Atualize as fotos para tentar novamente.</p>}
          {staff && pending.length>0 && <div className="rounded-xl bg-amber-50 p-3 text-amber-950">
            <p className="font-semibold">Pedidos de revisão em aberto · {pending.length}</p>
            <button type="button" className={secondary+' mt-2'} onClick={()=>change(pending[0])}>Abrir pedido mais recente</button>
          </div>}
          {result.enabled && <Evolution photos={photos} staff={staff} />}
          <p className="font-bold">{photos.length === 1 ? '1 foto registrada' : photos.length + ' fotos registradas'}</p>
          <ul className="divide-y divide-slate-200">
            {groups.slice(0,limit).map(group => <li key={group[0].id} className="py-3">
              <p className="font-semibold">{formatDay(group[0].captured_on)}{group[0].review?.visit && ' · '+group[0].review.visit}{group.length>1 && ' · '+group.length+' fotos'}</p>
              {group.map(item => <div key={item.id} className="flex flex-wrap justify-between items-center gap-3 py-2">
              <div>
                {item.original && <p className="text-sm">Foto inicial</p>}
                {item.requested && <p className="text-sm font-semibold text-amber-800">Revisão solicitada</p>}
                {item.reviewed && <p className="text-sm font-semibold text-indigo-800">Contorno revisado pela equipe</p>}
                <p className="text-sm text-slate-600">{item.area_cm2 ? areaText(Number(item.area_cm2)) : 'Sem medição da equipe'} · Enviada em {new Date(item.created_at).toLocaleDateString('pt-BR')}</p>
              </div>
              <button onClick={() => change(item)} className={secondary}><ImageIcon aria-hidden="true" size={18} />Ver foto</button>
              </div>)}
            </li>)}
          </ul>
          {groups.length > limit && <button className={secondary} onClick={() => setLimit(n => n + 10)}>Mostrar mais fotos</button>}
        </>}
        <p className="text-sm text-slate-700">O envio não é monitorado em tempo real. Se houver febre com ferida, escurecimento súbito do pé ou mal-estar intenso, procure uma urgência imediatamente.</p>
      </>}
  </div>;
}
