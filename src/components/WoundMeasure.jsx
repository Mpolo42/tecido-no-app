import { useId, useRef, useState } from 'react';
import { prepareReview, reviewedArea, suggestAt, validVisit } from '../lib/reviewGeometry';
import { proposeContour } from '../lib/segmentModel.js';
import { suggestOutline } from '../lib/outline';

const buttonClass = 'min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50';
const emptyConfirmations = () => ({ scale: false, lesion: false, date: false });

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function isCaptureDate(value, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01' || value > today) return false;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isFinite(parsed.getTime()) && `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}` === value;
}

function MeasurementEditor({ src, initialDate, onSave, onCancel, busy, reviewEnabled, initialReview, initialVisit, initialArea }) {
  const id = useId();
  const imageRef = useRef(null);
  const svgRef = useRef(null);
  const errorRef = useRef(null);
  const dragging = useRef(null);
  const suppressClick = useRef(false);
  const submitting = useRef(false);
  const [image, setImage] = useState({ width: 0, height: 0, failed: false });
  const [date, setDate] = useState(typeof initialDate === 'string' ? initialDate.slice(0, 10) : '');
  const [dateTouched, setDateTouched] = useState(false);
  const [reference, setReference] = useState(2);
  const [visit, setVisit] = useState(reviewEnabled && validVisit(initialVisit) ? initialVisit : '');
  const [assisted, setAssisted] = useState(false);
  const [choosingCenter, setChoosingCenter] = useState(false);
  const [scale, setScale] = useState([]);
  const [points, setPoints] = useState([]);
  const [closed, setClosed] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [confirmations, setConfirmations] = useState(emptyConfirmations);
  const [manualBackup, setManualBackup] = useState(null);
  const [suggesting, setSuggesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const today = localToday();
  const ready = image.width > 0 && image.height > 0 && !image.failed;
  const working = Boolean(busy || saving || suggesting);
  const validDate = isCaptureDate(date, today);
  const visual = reference === null;
  const readyForContour = visual || scale.length === 2;
  const removingArea = visual && initialArea != null;
  const confirmed = confirmations.date && confirmations.lesion && ((visual && !removingArea) || confirmations.scale);
  const currentCursor = cursor || { x: image.width / 2, y: image.height / 2 };
  const radius = Math.max(image.width, image.height) / 110;

  function calculateArea(contour = points) {
    return reviewedArea({ points: contour, scale, width: image.width, height: image.height, reference });
  }

  let area = null;
  if (ready && closed && !visual) {
    try { area = calculateArea(); } catch { /* Validation at closure and submission includes the actionable error. */ }
  }
  const canConfirm = ready && closed && !choosingCenter && (visual || area !== null);

  const fail = (message) => {
    setError(message);
    window.requestAnimationFrame(() => errorRef.current?.focus());
  };

  const invalidate = () => {
    setClosed(false);
    setConfirmations(emptyConfirmations());
    setError('');
    setNotice('');
  };

  function loadImage(event) {
    const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
    setImage({ width, height, failed: !width || !height });
    if (!reviewEnabled || !initialReview || !width || !height) return;
    try {
      const { review } = prepareReview(initialReview, { width, height });
      setReference(review.reference);
      setPoints(review.points);
      setScale(review.scale);
      setAssisted(review.assisted);
      setVisit(review.visit);
      setClosed(true);
      setNotice(review.assisted ? 'Marcação anterior carregada com sugestão assistida. Confira a borda e a data.' : 'Marcação anterior carregada. Revise o contorno e a data antes de salvar.');
    } catch {
      fail('Não foi possível recuperar a marcação anterior para esta foto. Faça uma nova marcação se desejar substituí-la.');
    }
  }

  function changeReference(event) {
    invalidate();
    setChoosingCenter(false);
    setScale([]);
    setReference(event.target.value === 'visual' ? null : Number(event.target.value));
  }

  function imagePoint(event, clamp = false) {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    try {
      const point = svgRef.current.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      const original = point.matrixTransform(matrix.inverse());
      if (!Number.isFinite(original.x) || !Number.isFinite(original.y)) return null;
      if (!clamp && (original.x < 0 || original.y < 0 || original.x > image.width || original.y > image.height)) return null;
      return { x: Math.min(image.width, Math.max(0, original.x)), y: Math.min(image.height, Math.max(0, original.y)) };
    } catch { return null; }
  }

  function addPoint(point) {
    if (!ready || working || !point) return;
    if (choosingCenter) { suggest('model', point); return; }
    if (closed) return;
    const list = readyForContour ? points : scale;
    if (list.some((existing) => Math.hypot(existing.x - point.x, existing.y - point.y) < 0.5)) {
      fail('Esse ponto já foi marcado. Escolha outro ponto da imagem.');
      return;
    }
    if (readyForContour && points.length >= 256) {
      fail('O contorno atingiu 256 pontos. Ajuste os existentes ou reinicie as marcações.');
      return;
    }
    invalidate();
    setCursor(point);
    if (!readyForContour) setScale((previous) => [...previous, point]);
    else setPoints((previous) => [...previous, point]);
  }

  function handleImageClick(event) {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (event.detail === 0) return;
    addPoint(imagePoint(event));
  }

  function handleKeyDown(event) {
    if (!ready || working || (closed && !choosingCenter)) return;
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (moves[event.key]) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const [dx, dy] = moves[event.key];
      setCursor({ x: Math.min(image.width, Math.max(0, currentCursor.x + dx * step)), y: Math.min(image.height, Math.max(0, currentCursor.y + dy * step)) });
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      addPoint(currentCursor);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setCursor({ x: image.width / 2, y: image.height / 2 });
    }
  }

  function startDrag(event, kind, index) {
    if (working || choosingCenter || event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick.current = true;
    dragging.current = { kind, index, pointerId: event.pointerId };
    svgRef.current?.setPointerCapture(event.pointerId);
    invalidate();
  }

  function moveDrag(event) {
    const active = dragging.current;
    if (!active || event.pointerId !== active.pointerId || working) return;
    const point = imagePoint(event, true);
    if (!point) return;
    const update = active.kind === 'scale' ? setScale : setPoints;
    update((previous) => previous.map((existing, index) => index === active.index ? point : existing));
    setCursor(point);
  }

  function endDrag(event) {
    if (!dragging.current || dragging.current.pointerId !== event.pointerId) return;
    dragging.current = null;
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    window.setTimeout(() => { suppressClick.current = false; }, 0);
  }

  function undo() {
    if (working) return;
    invalidate();
    if (points.length && (readyForContour || !scale.length)) {
      setPoints((previous) => previous.slice(0, -1));
      if (points.length === 1) setAssisted(false);
    }
    else setScale((previous) => previous.slice(0, -1));
  }

  function reset() {
    if (working) return;
    invalidate();
    setScale([]);
    setPoints([]);
    setCursor(null);
    setManualBackup(null);
    setAssisted(false);
    setChoosingCenter(false);
    setNotice(visual ? 'Marcações reiniciadas. Marque a borda ou solicite uma sugestão.' : 'Marcações reiniciadas. Marque os dois pontos da referência selecionada.');
  }

  function finishContour() {
    if (working || !ready || !readyForContour || choosingCenter) return;
    try {
      calculateArea();
      setClosed(true);
      setError('');
      setConfirmations(emptyConfirmations());
      setNotice('Contorno concluído. Confira a data e as marcações antes de salvar.');
    } catch (cause) { fail(cause instanceof Error ? cause.message : 'Confira os pontos da escala e do contorno.'); }
  }

  async function suggest(method, seed = null) {
    if (working || !ready || !readyForContour) return;
    const model = method === 'model';
    if (model ? !reviewEnabled : points.length < 3) return;
    setChoosingCenter(false);
    setSuggesting(true);
    setError('');
    setNotice('Calculando uma sugestão local…');
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      if (!imageRef.current) return;
      const suggestion = model ? suggestAt(imageRef.current, seed, proposeContour)
        : suggestOutline(imageRef.current, points.map((point) => ({ ...point })));
      calculateArea(suggestion);
      if (!manualBackup) setManualBackup({ points, assisted });
      setPoints(suggestion.map(({ x, y }) => ({ x, y })));
      setAssisted(true);
      setCursor(null);
      invalidate();
      setNotice('Revise o traçado sugerido. Arraste os pontos para corrigir a borda e conclua o contorno.');
    } catch (cause) {
      setNotice('A marcação anterior foi preservada.');
      fail(cause instanceof Error && !(cause instanceof DOMException) ? cause.message : 'Não foi possível sugerir o contorno. Continue a marcação manual.');
    } finally { setSuggesting(false); }
  }

  function restoreManual() {
    if (working || !manualBackup) return;
    invalidate();
    setChoosingCenter(false);
    setPoints(manualBackup.points);
    setAssisted(manualBackup.assisted);
    setManualBackup(null);
    setNotice('Marcação anterior restaurada. Confira os pontos antes de salvar.');
  }

  async function save(event) {
    event.preventDefault();
    if (working || submitting.current) return;
    setDateTouched(true);
    if (!ready) { fail('Aguarde o carregamento de uma fotografia válida.'); return; }
    if (!isCaptureDate(date, localToday())) { fail('Informe uma data de captura válida, até hoje.'); return; }
    if (reviewEnabled && !validVisit(visit)) { fail('Use V e de 4 a 8 dígitos ou deixe o código em branco.'); return; }
    if (!canConfirm) { fail('Conclua e revise o contorno antes de salvar.'); return; }
    if (!confirmed) { fail('Confira as confirmações da equipe antes de salvar.'); return; }
    let result;
    try {
      result = reviewEnabled ? prepareReview({
        width: image.width, height: image.height, points, scale, reference, visit, assisted,
      }, image) : { area: calculateArea() };
    } catch (cause) { fail(cause instanceof Error ? cause.message : 'A área não é válida. Confira as marcações.'); return; }
    if (typeof onSave !== 'function') { fail('Não foi possível salvar a medição. Tente novamente.'); return; }
    submitting.current = true;
    setSaving(true);
    setError('');
    try { await onSave({ date, ...result }); }
    catch { fail('Não foi possível salvar. As marcações foram mantidas. Confira a conexão, o código de visita e a data antes de tentar novamente.'); }
    finally { submitting.current = false; setSaving(false); }
  }

  function markers(list, kind) {
    return list.map((point, index) => <g key={`${kind}-${index}`} aria-hidden="true">
      <circle cx={point.x} cy={point.y} r={list.length > 20 ? radius * 0.6 : radius} fill={kind === 'scale' ? '#fbbf24' : '#6366f1'} stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />
      {(kind === 'scale' || list.length <= 20) && <text x={point.x + radius * 1.5} y={point.y - radius * 1.5} fontSize={radius * 2.5} fill="white" stroke="#0f172a" strokeWidth={radius / 4} paintOrder="stroke" pointerEvents="none">{kind === 'scale' ? `E${index + 1}` : index + 1}</text>}
      <circle cx={point.x} cy={point.y} r={radius * (list.length > 20 ? 1.4 : 2.5)} fill="transparent" pointerEvents={choosingCenter ? 'none' : 'auto'} onPointerDown={(event) => startDrag(event, kind, index)} style={{ touchAction: 'none', cursor: working ? 'default' : 'grab' }} />
    </g>);
  }

  const status = !ready ? 'Aguardando a fotografia.'
    : choosingCenter ? 'Indique o centro da ferida na imagem para calcular uma sugestão.'
    : !readyForContour ? `Escala com ${scale.length} de 2 pontos. Marque as extremidades de uma referência visível de ${reference} cm.`
    : closed ? 'Contorno concluído. Revise o resultado e as confirmações.'
    : `Contorno com ${points.length} ponto${points.length === 1 ? '' : 's'}. Marque ao menos 3 pontos na borda em sequência e conclua.`;

  return <form onSubmit={save} noValidate aria-labelledby={`${id}-title`} aria-busy={working} className="space-y-5 text-slate-900">
    <div>
      <h3 id={`${id}-title`} className="text-xl font-bold">{reviewEnabled ? 'Revisar contorno da ferida' : 'Medir área na fotografia'}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">Uso pela equipe. Ângulo, curvatura e iluminação podem alterar o contorno e a área aparente. Confira a marcação antes de salvar.</p>
    </div>

    <fieldset disabled={working} className="space-y-2">
      <label htmlFor={`${id}-date`} className="block font-semibold">Data de captura da foto <span className="text-sm font-normal">(obrigatória)</span></label>
      <input id={`${id}-date`} type="date" required min="1900-01-01" max={today} value={date} onBlur={() => setDateTouched(true)} onChange={(event) => { setDate(event.target.value); setConfirmations(emptyConfirmations()); setError(''); }} aria-invalid={dateTouched && !validDate} aria-describedby={`${id}-date-help`} className="min-h-11 w-full rounded-xl border-2 border-slate-300 bg-white px-3 py-3 focus:outline-indigo-600 sm:max-w-xs" />
      <p id={`${id}-date-help`} className={`text-sm ${dateTouched && !validDate ? 'font-semibold text-rose-700' : 'text-slate-600'}`}>{dateTouched && !validDate ? 'Informe a data real de captura, sem data futura.' : 'Use a data em que a fotografia foi feita, que pode ser diferente da data de envio.'}</p>
      {reviewEnabled && <div className="mt-3">
        <label htmlFor={`${id}-visit`} className="block font-semibold">Código da visita (opcional)</label>
        <input id={`${id}-visit`} type="text" disabled={working || !ready} maxLength={9} autoComplete="off" spellCheck={false}
          aria-describedby={`${id}-visit-help`} aria-invalid={!validVisit(visit)} value={visit}
          onChange={event => { setVisit(event.target.value.toUpperCase()); setError(''); setConfirmations(emptyConfirmations()); }}
          className="mt-2 min-h-11 w-full rounded-xl border-2 border-slate-300 p-3 sm:max-w-xs" />
        <p id={`${id}-visit-help`} className={`mt-1 text-sm ${validVisit(visit) ? 'text-slate-600' : 'font-semibold text-rose-700'}`}>
          Use V e de 4 a 8 dígitos, sem nomes. Repita o código nas fotos da mesma ferida e visita. Sem código, as fotos serão agrupadas pela data.
        </p>
      </div>}
    </fieldset>

    <label className="block font-semibold">Comprimento de referência
      <select disabled={working || !ready || (!reviewEnabled && scale.length > 0)} value={reference ?? 'visual'} onChange={changeReference} className="block w-full rounded-xl p-3 mt-2 border border-slate-300">
        <option value="2">2 cm · lado externo preto do marcador</option>
        <option value="1">1 cm · intervalo de uma régua</option>
        {reviewEnabled && <option value="visual">Sem escala · salvar apenas o contorno</option>}
      </select>
      {reviewEnabled && !visual && !scale.length && <span className="mt-1 block text-sm font-normal text-slate-600">Se não houver referência visível, escolha “Sem escala” para marcar ou sugerir o contorno.</span>}
      {scale.length > 0 && <span className="block mt-1 text-sm text-slate-600 font-normal">{reviewEnabled ? 'Trocar a referência apaga os pontos da escala e preserva o contorno.' : 'Reinicie a marcação para trocar a referência.'}</span>}
    </label>
    <ol className="grid gap-2 text-sm sm:grid-cols-2" aria-label="Etapas da marcação">
      {visual ? <li className="rounded-xl border border-slate-200 bg-slate-50 p-3"><strong>1. Sem escala</strong><br />Você poderá salvar o contorno sem calcular uma área física.</li> :
      <li className={`rounded-xl border p-3 ${scale.length < 2 ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}><strong>1. Escala de {reference} cm</strong><br />Marque dois pontos na referência visível, no mesmo plano da lesão e sem contato com ela. Se a referência não estiver na foto, não estime a escala.</li>}
      <li className={`rounded-xl border p-3 ${readyForContour ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200 bg-slate-50'}`}><strong>2. Contorno da lesão</strong><br />Toque ou clique na borda, em sequência ao redor da lesão. Use “Concluir contorno” para ligar o último ponto ao primeiro.</li>
    </ol>

    {reviewEnabled && readyForContour && <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
      <p className="text-sm text-indigo-950">Você pode traçar à mão ou pedir uma sugestão experimental. O modelo roda neste aparelho e pode incluir pele ou sombras. Revise toda a borda.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={working || !ready} onClick={() => suggest('model')} className={buttonClass}>Sugerir contorno</button>
        <button type="button" disabled={working || !ready} aria-pressed={choosingCenter} onClick={() => {
          if (!choosingCenter) {
            setConfirmations(emptyConfirmations());
            setError('');
            setNotice('');
            svgRef.current?.focus();
          }
          setChoosingCenter(!choosingCenter);
        }} className={buttonClass}>{choosingCenter ? 'Cancelar escolha do centro' : 'Indicar centro da ferida'}</button>
      </div>
      {choosingCenter && <p role="status" className="mt-2 text-sm font-semibold">Toque no centro da ferida ou posicione o cursor com as setas e pressione Enter.</p>}
    </div>}

    <div>
      <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-slate-950">
        <img ref={imageRef} src={src} alt="Fotografia da lesão em avaliação para marcação da escala e do contorno" draggable={false} onLoad={loadImage} onError={() => setImage({ width: 0, height: 0, failed: true })} className="block max-h-[60dvh] w-full object-contain" />
        {ready && <svg ref={svgRef} viewBox={`0 0 ${image.width} ${image.height}`} preserveAspectRatio="xMidYMid meet" role="group" aria-label="Superfície de marcação na fotografia" aria-describedby={`${id}-keyboard ${id}-status`} aria-disabled={working} tabIndex={working ? -1 : 0} onFocus={() => { if (!cursor && !working && (!closed || choosingCenter)) setCursor({ x: image.width / 2, y: image.height / 2 }); }} onClick={handleImageClick} onKeyDown={handleKeyDown} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} className={`absolute inset-0 h-full w-full focus-visible:outline-4 focus-visible:-outline-offset-4 focus-visible:outline-amber-300 ${working || (closed && !choosingCenter) ? '' : 'cursor-crosshair'}`} style={{ touchAction: 'manipulation' }}>
          <title>Marcações em pixels da fotografia original</title>
          {scale.length === 2 && <line x1={scale[0].x} y1={scale[0].y} x2={scale[1].x} y2={scale[1].y} stroke="#fbbf24" strokeWidth="3" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {points.length > 1 && (closed ? <polygon points={points.map((point) => `${point.x},${point.y}`).join(' ')} fill="#6366f1" fillOpacity="0.25" stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" /> : <polyline points={points.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />)}
          {markers(scale, 'scale')}
          {markers(points, 'contour')}
          {(choosingCenter || (cursor && !closed)) && <g aria-hidden="true" pointerEvents="none" stroke="#facc15" strokeWidth="2" vectorEffect="non-scaling-stroke">
            <line x1={currentCursor.x - radius * 2} y1={currentCursor.y} x2={currentCursor.x + radius * 2} y2={currentCursor.y} />
            <line x1={currentCursor.x} y1={currentCursor.y - radius * 2} x2={currentCursor.x} y2={currentCursor.y + radius * 2} />
          </g>}
        </svg>}
      </div>
      {image.failed ? <p role="alert" className="mt-2 font-semibold text-rose-700">Não foi possível carregar a fotografia. Feche e tente abrir a foto novamente.</p> : !ready && <p role="status" className="mt-2 text-sm text-slate-600">Carregando fotografia…</p>}
      <p id={`${id}-keyboard`} className="mt-2 text-sm leading-relaxed text-slate-600">Você pode arrastar os pontos para ajustar a marcação. No teclado, foque a imagem e use as setas para mover o cursor, Shift + seta para 10 pixels, Home para centralizar e Enter ou Espaço para marcar. Para reabrir a marcação, use “Editar contorno”.</p>
      <p id={`${id}-status`} role="status" aria-live="polite" className="mt-2 font-semibold text-indigo-900">{status}</p>
      {(choosingCenter || (cursor && !closed)) && <p className="mt-1 text-xs text-slate-600">Cursor na imagem original: x {Math.round(currentCursor.x)}, y {Math.round(currentCursor.y)} pixels.</p>}
    </div>

    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={working || choosingCenter || (!scale.length && !points.length)} onClick={undo} className={buttonClass}>Desfazer último ponto</button>
      <button type="button" disabled={working || (!scale.length && !points.length)} onClick={reset} className={buttonClass}>Reiniciar marcações</button>
      <button type="button" disabled={working || choosingCenter || !ready || !readyForContour || points.length < 3} onClick={() => { if (closed) invalidate(); else finishContour(); }} className={buttonClass}>{closed ? 'Editar contorno' : 'Concluir contorno'}</button>
    </div>

    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-sm leading-relaxed text-slate-600">{reviewEnabled ? 'Após marcar a borda à mão, você pode testar um ajuste pelas cores da foto. Sempre confira o resultado.' : 'Um modelo experimental pode sugerir um ajuste do contorno a partir das cores da foto. O processamento é local e pode confundir sombras, pele e iluminação. A revisão manual continua obrigatória.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={working || choosingCenter || !ready || !readyForContour || points.length < 3 || Boolean(manualBackup)} onClick={() => suggest('refine')} className={buttonClass}>{suggesting ? 'Sugerindo contorno…' : 'Sugerir ajuste por cores'}</button>
        {manualBackup && <button type="button" disabled={working} onClick={restoreManual} className={buttonClass}>{reviewEnabled ? 'Desfazer sugestão' : 'Restaurar contorno manual'}</button>}
      </div>
      {manualBackup && <p className="mt-2 text-sm font-semibold text-indigo-900">Confira as alterações. Você pode restaurar a marcação que existia antes da sugestão.</p>}
    </div>

    {visual ? <p className={`rounded-xl p-4 font-semibold ${removingArea ? 'bg-amber-100 text-amber-950' : 'bg-slate-100'}`}>
      {removingArea ? 'Ao salvar sem escala, a medição anterior será retirada da comparação.' : 'Apenas o contorno será registrado, sem estimativa de área.'}
    </p> : <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
      <p className="font-semibold text-indigo-950">Área estimada</p>
      <output className="mt-1 block text-3xl font-bold tabular-nums text-indigo-950" aria-live="polite">{area === null ? '—' : `${new Intl.NumberFormat('pt-BR', { maximumSignificantDigits: 4 }).format(area)} cm²`}</output>
      <p className="mt-2 text-sm text-indigo-950">{closed && area !== null ? 'Confira a marcação e a referência antes de registrar esta estimativa.' : 'Defina a escala e conclua um contorno válido para calcular.'}</p>
    </div>}

    <fieldset disabled={working || !canConfirm} className="space-y-3 rounded-xl border border-slate-300 p-4 disabled:opacity-60">
      <legend className="px-1 font-bold">Conferência do profissional — todas obrigatórias</legend>
      {[
        ...(!visual ? [['scale', `Conferi que a referência representa ${reference} cm, está no mesmo plano da lesão e não está em contato com ela.`]]
          : removingArea ? [['scale', 'Confirmo que desejo retirar a medição anterior e salvar apenas o contorno.']] : []),
        ['lesion', 'Conferi que esta foto é da mesma lesão acompanhada e revisei todo o contorno, inclusive qualquer sugestão aplicada.'],
        ['date', 'Conferi que a data informada é a data real de captura da fotografia.'],
      ].map(([name, label]) => <label key={name} className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed">
        <input type="checkbox" required checked={confirmations[name]} onChange={(event) => { setConfirmations((previous) => ({ ...previous, [name]: event.target.checked })); setError(''); }} className="mt-1 h-5 w-5 shrink-0 accent-indigo-700" />
        <span>{label}</span>
      </label>)}
    </fieldset>

    {notice && <p role="status" className="text-sm font-semibold text-slate-700">{notice}</p>}
    {error && <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-800 focus:outline-2 focus:outline-rose-700">{error}</p>}
    <div className="flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
      <button type="button" disabled={working} onClick={onCancel} className={buttonClass}>Cancelar</button>
      <button type="submit" disabled={working || !validDate || !validVisit(visit) || !canConfirm || !confirmed} className="min-h-11 rounded-xl bg-indigo-700 px-5 py-3 font-bold text-white hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50">{busy || saving ? 'Salvando…' : visual ? 'Salvar contorno' : 'Salvar medição'}</button>
    </div>
  </form>;
}

export default function WoundMeasure({ src, initialDate, onSave, onCancel, busy = false,
  reviewEnabled = false, initialReview = null, initialArea = null, initialVisit = '' }) {
  if (typeof src !== 'string' || !src.startsWith('blob:')) return <div className="space-y-4">
    <p role="alert" className="font-semibold text-rose-800">Abra uma fotografia local válida antes de iniciar a medição.</p>
    <button type="button" disabled={busy} onClick={onCancel} className={buttonClass}>Voltar</button>
  </div>;
  return <MeasurementEditor key={src} src={src} initialDate={initialDate} onSave={onSave} onCancel={onCancel} busy={busy}
    reviewEnabled={reviewEnabled} initialReview={initialReview} initialArea={initialArea} initialVisit={initialVisit} />;
}
