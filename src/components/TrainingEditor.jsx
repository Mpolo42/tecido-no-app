import { useId, useRef, useState } from 'react';
import {
  Check, ChevronLeft, ChevronRight, Eraser, Eye, EyeOff, Maximize2, Move, PenLine,
  Redo2, RotateCcw, ScanLine, SlidersHorizontal, Trash2, Undo2, ZoomIn, ZoomOut,
} from 'lucide-react';
import { VERTEX_LIMIT, clampPoint, closestVertex, draftIssue, insertAtEdge, localPoint } from '../lib/trainingEditor.js';

const tool = 'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 aria-pressed:bg-indigo-100 aria-pressed:text-indigo-900 disabled:cursor-not-allowed disabled:opacity-40';
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const align = value => Math.round(value * 100) / 100;
const iconProps = { size: 18, 'aria-hidden': true };

function IconButton({ label, children, ...props }) {
  return <button type="button" title={label} aria-label={label} className={tool} {...props}>{children}</button>;
}

function Level({ name, value, onChange }) {
  return <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm font-medium">
    {name}
    <input type="range" min={50} max={150} step={5} value={value} aria-valuetext={value+'%'}
      onChange={event => onChange(Number(event.target.value))} className="h-8 w-20 flex-1 accent-indigo-700" />
    <span aria-hidden="true" className="w-11 text-right tabular-nums">{value}%</span>
  </label>;
}

export default function TrainingEditor({ src, width, height, points, onChange, suggestion, readOnly = false, disabled = false }) {
  const id = useId();
  const viewport = useRef(null);
  const svg = useRef(null);
  const gesture = useRef(null);
  const [image, setImage] = useState('loading');
  const [zoom, setZoom] = useState(1);
  const [light, setLight] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [levels, setLevels] = useState(false);
  const [visible, setVisible] = useState(true);
  const [manual, setManual] = useState(false);
  const [mode, setMode] = useState(points.length >= 3 ? 'adjust' : 'draw');
  const [selected, setSelected] = useState(-1);
  const [moving, setMoving] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [before, setBefore] = useState([]);
  const [after, setAfter] = useState([]);
  const [message, setMessage] = useState('');
  const ready = image === 'ready' && !disabled;
  const editing = ready && !readOnly;
  const writable = editing && visible && mode !== 'pan';
  const active = selected >= 0 && selected < points.length ? selected : -1;
  const canSuggest = !readOnly && Boolean(suggestion?.length) && !draftIssue(suggestion, width, height);
  const preview = canSuggest && !manual && !points.length;
  const applied = canSuggest && points.length === suggestion.length &&
    points.every((p, i) => p.x === suggestion[i].x && p.y === suggestion[i].y);
  const drawing = moving && writable && active >= 0 ? points.map((point,i) => i === active ? moving : point) : points;
  const path = (preview ? suggestion : drawing).map(p => p.x+','+p.y).join(' ');
  const problem = points.length >= 3 ? draftIssue(points, width, height) : '';

  function choose(index) {
    setSelected(index);
    setCursor(null);
    setMessage('');
  }
  function changeMode(next) {
    setMode(next);
    setVisible(true);
    choose(-1);
  }
  function snapshot() {
    return { points, manual, mode: mode === 'pan' ? (points.length >= 3 ? 'adjust' : 'draw') : mode };
  }
  function restore(entry) {
    changeMode(entry.mode);
    setManual(entry.manual);
    onChange(entry.points);
  }
  function history(redo) {
    const stack = redo ? after : before;
    if (!editing || !stack.length || gesture.current) return;
    (redo ? setAfter : setBefore)(stack.slice(0, -1));
    (redo ? setBefore : setAfter)(previous => [...previous, snapshot()]);
    restore(stack.at(-1));
    setMessage(redo ? 'Alteração refeita.' : 'Alteração desfeita.');
  }
  function update(next, index = -1, nextMode = mode) {
    if (!editing || next.length > VERTEX_LIMIT || gesture.current) return;
    setBefore(previous => [...previous.slice(-99), snapshot()]);
    setAfter([]);
    restore({ points: next, mode: nextMode, manual: true });
    choose(index);
  }
  function remove() {
    if (active < 0 || !writable) return;
    update(points.filter((_, i) => i !== active), -1, points.length <= 3 ? 'draw' : mode);
  }
  function add(point) {
    if (!writable) return;
    if (points.length >= VERTEX_LIMIT) return setMessage('Limite de 256 pontos. Mova ou remova um ponto existente.');
    if (closestVertex(points, point, 0.01) >= 0) return setMessage('Já existe um ponto nesse local.');
    const index = mode === 'draw' ? points.length : insertAtEdge(points, point);
    // Keep keyboard drawing on the free cursor so the next arrow does not move
    // the vertex that was just placed.
    update([...points.slice(0, index), point, ...points.slice(index)], mode === 'draw' ? -1 : index);
  }
  function resize(next) {
    const box = viewport.current;
    const frame = svg.current;
    if (!box || !frame || gesture.current) return;
    const old = frame.getBoundingClientRect(), bounds = box.getBoundingClientRect();
    const target = (visible && (points[active] || cursor)) || localPoint({
      clientX: bounds.left + box.clientWidth / 2, clientY: bounds.top + box.clientHeight / 2,
    }, old, width, height);
    setZoom(next);
    requestAnimationFrame(() => {
      if (!frame.isConnected || !target) return;
      const rect = frame.getBoundingClientRect(), outer = box.getBoundingClientRect();
      box.scrollBy(rect.left - outer.left + rect.width * target.x / width - box.clientWidth / 2,
        rect.top - outer.top + rect.height * target.y / height - box.clientHeight / 2);
    });
  }

  function guide(point) {
    // Bring the keyboard cursor into the viewport without scrolling the page.
    const box = viewport.current;
    const bounds = box.getBoundingClientRect(), rect = svg.current.getBoundingClientRect();
    const offset = (value, size) => value < 18 ? value - 18 : Math.max(0, value - size + 18);
    box.scrollBy(offset(rect.left - bounds.left + rect.width * point.x / width, box.clientWidth),
      offset(rect.top - bounds.top + rect.height * point.y / height, box.clientHeight));
  }
  function cycle(step) {
    if (!points.length || !writable) return;
    const i = active === -1 ? (step > 0 ? 0 : points.length - 1) : (active + step + points.length) % points.length;
    choose(i);
    guide(points[i]);
    svg.current.focus({ preventScroll: true });
  }
  function pointerDown(e) {
    if (!ready || gesture.current || e.button !== 0 || !e.isPrimary) return;
    const pan = !writable;
    if (pan && (e.pointerType === 'touch' || zoom === 1)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const origin = localPoint(e, rect, width, height);
    if (!origin) return;
    const index = pan ? -1 : closestVertex(points, origin, (e.pointerType === 'touch' ? 16 : 9) * width / rect.width);
    if (!pan) choose(index);
    gesture.current = { id: e.pointerId, index, pan, x: e.clientX, y: e.clientY,
      left: viewport.current.scrollLeft, top: viewport.current.scrollTop, origin };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!pan) e.currentTarget.focus({ preventScroll: true });
  }
  function position(e, action) {
    const p = localPoint(e, e.currentTarget.getBoundingClientRect(), width, height);
    if (!p) return null;
    const anchor = points[action.index] || action.origin;
    return clampPoint(align(anchor.x + p.x - action.origin.x), align(anchor.y + p.y - action.origin.y), width, height);
  }
  function pointerMove(e) {
    const action = gesture.current;
    if (!action || action.id !== e.pointerId) return;
    const dx = e.clientX - action.x, dy = e.clientY - action.y;
    if (!action.drag && Math.hypot(dx, dy) < 3) return;
    action.drag = true;
    if (action.pan) viewport.current.scrollTo(action.left - dx, action.top - dy);
    else if (writable && action.index >= 0) setMoving(position(e, action));
  }
  function finish(e) {
    const action = gesture.current;
    if (!action || action.id !== e.pointerId) return;
    gesture.current = null;
    setMoving(null);
    if (!writable || action.pan || e.type !== 'pointerup') return;
    const point = position(e, action);
    if (!point) return;
    if (action.index >= 0) {
      if (action.drag) update(points.map((p,i) => i === action.index ? point : p), action.index);
    } else if (!action.drag) add(point);
  }
  function keyboard(event) {
    if (!editing || gesture.current || event.altKey) return;
    const key = event.key;
    if (event.ctrlKey || event.metaKey) {
      if (['z','y'].includes(key.toLowerCase())) {
        event.preventDefault();
        history(event.shiftKey || key.toLowerCase() === 'y');
      }
      return;
    }
    if (!writable) return;
    const here = points[active] || cursor || { x: width / 2, y: height / 2 };
    if (Object.hasOwn(directions,key)) {
      event.preventDefault();
      const [dx, dy] = directions[key], step = event.shiftKey ? 10 : 1;
      const point = clampPoint(here.x + dx * step, here.y + dy * step, width, height);
      if (active >= 0) update(points.map((p,i) => i === active ? point : p), active);
      else setCursor(point);
      guide(point);
    } else if (key === 'Enter' || key === ' ' || key === 'Escape') {
      event.preventDefault();
      if (active < 0 && key !== 'Escape') add(here);
      else choose(-1);
      setCursor(here);
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      remove();
    } else if (key === '[' || key === ']') {
      event.preventDefault();
      cycle(key === ']' ? 1 : -1);
    }
  }
  return <section aria-label="Editor de contorno" className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center gap-x-1 rounded-xl border border-slate-200 bg-white p-1">
      {!readOnly && <>
        <button type="button" className={tool} aria-pressed={visible && mode === 'draw'} disabled={!editing} onClick={() => changeMode('draw')}>
          <PenLine {...iconProps} />Desenhar
        </button>
        <button type="button" className={tool} aria-pressed={visible && mode === 'adjust'} disabled={!editing || points.length < 3} onClick={() => changeMode('adjust')}>
          <ScanLine {...iconProps} />Ajustar
        </button>
      </>}
      <IconButton label={visible ? 'Ocultar contorno' : 'Mostrar contorno'} disabled={!ready} onClick={() => setVisible(v => !v)}>
        {visible ? <Eye {...iconProps} /> : <EyeOff {...iconProps} />}
      </IconButton>
      {!readOnly && <IconButton label="Mover foto" aria-pressed={mode === 'pan'} disabled={!ready} onClick={() => changeMode('pan')}><Move {...iconProps} /></IconButton>}
      <div className="ml-auto flex items-center gap-0.5">
        <IconButton label="Reduzir" disabled={!ready || zoom === 1} onClick={() => resize(zoom - 0.5)}><ZoomOut {...iconProps} /></IconButton>
        <span className="min-w-10 text-center text-xs font-bold tabular-nums text-slate-700">{zoom * 100}%</span>
        <IconButton label="Ampliar" disabled={!ready || zoom >= 6} onClick={() => resize(zoom + 0.5)}><ZoomIn {...iconProps} /></IconButton>
        <IconButton label="Ajustar imagem" disabled={!ready || zoom === 1} onClick={() => resize(1)}><Maximize2 {...iconProps} /></IconButton>
        <IconButton label="Brilho e contraste" aria-expanded={levels} disabled={!ready} onClick={() => setLevels(v => !v)}><SlidersHorizontal {...iconProps} /></IconButton>
      </div>
    </div>
    {levels && <div className="flex flex-wrap items-center gap-x-4 rounded-lg bg-slate-100 px-3 text-slate-800">
      <Level name="Brilho" value={light} onChange={setLight} />
      <Level name="Contraste" value={contrast} onChange={setContrast} />
      <IconButton label="Restaurar a iluminação original" onClick={() => { setLight(100); setContrast(100); }}><RotateCcw {...iconProps} /></IconButton>
    </div>}
    <div className="overflow-hidden rounded-xl bg-slate-950 text-white">
      <div ref={viewport} className="max-h-[58dvh] overflow-auto overscroll-contain" tabIndex={writable ? -1 : 0}
        role="group" aria-label="Visualização da fotografia">
        <div className="relative mx-auto select-none" style={{ width: 'min('+zoom*100+'%, '+zoom*58*width/height+'dvh)', aspectRatio: width+'/'+height }}>
          <img src={src} alt="Fotografia para revisão do contorno" draggable={false}
            className="absolute inset-0 h-full w-full" style={{filter: 'brightness('+light+'%) contrast('+contrast+'%)'}}
            onLoad={({ currentTarget: photo }) => setImage(photo.naturalWidth === width && photo.naturalHeight === height ? 'ready' : 'error')}
            onError={() => setImage('error')} />
          <svg ref={svg} tabIndex={writable ? 0 : -1} viewBox={'0 0 '+width+' '+height} preserveAspectRatio="none"
            role={writable ? 'application' : 'img'} aria-label={writable ? 'Área de edição do contorno' : 'Prévia da marcação'}
            aria-describedby={writable ? id+'-help '+id+'-status' : undefined}
            className={'absolute inset-0 h-full w-full '+(writable ? 'touch-none cursor-crosshair' : zoom > 1 ? 'cursor-grab active:cursor-grabbing' : '')}
            style={{ outlineOffset: '-4px' }}
            onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={finish} onLostPointerCapture={finish} onPointerCancel={finish}
            onKeyDown={keyboard}>
            {visible && image === 'ready' && <g pointerEvents="none">
              {path && <>
                <polygon points={path} stroke="#0f172a" strokeWidth="4" vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round" />
                <polygon points={path} stroke={preview ? '#fcd34d' : '#5efce8'} strokeWidth="2" strokeDasharray={preview ? '6 4' : undefined}
                  vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round" />
              </>}
              {writable && drawing.map(({x,y}, index) => <g key={index}>
                <circle cx={x} cy={y} r="0.01" stroke="#0f172a" strokeWidth="8" vectorEffect="non-scaling-stroke" />
                <circle cx={x} cy={y} r="0.01" stroke="#5efce8" strokeWidth="5" vectorEffect="non-scaling-stroke" />
              </g>)}
              {writable && (drawing[active] || cursor) && <g transform={'translate('+(drawing[active] || cursor).x+' '+(drawing[active] || cursor).y+')'}>
                <circle r="0.01" stroke="#0f172a" strokeWidth="15" vectorEffect="non-scaling-stroke" />
                <circle r="0.01" stroke="#fcd34d" strokeWidth="11" vectorEffect="non-scaling-stroke" />
                <circle r="0.01" stroke="#0f172a" strokeWidth="3" vectorEffect="non-scaling-stroke" />
              </g>}
            </g>}
          </svg>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-3 py-2 text-xs font-semibold">
        <span>{!visible ? 'Sem sobreposição' : preview ? 'Traço amarelo · sugestão da IA' : points.length ? 'Traço verde · contorno' : 'Sem marcação'}</span>
        <span className="tabular-nums">{points.length} de {VERTEX_LIMIT} pontos</span>
        {(light !== 100 || contrast !== 100) && <span className="text-amber-200">Luz ajustada só nesta tela</span>}
      </div>
    </div>
    {image === 'loading' && <p role="status">Preparando a fotografia…</p>}
    {image === 'error' && <p role="alert" className="text-rose-800">Não foi possível confirmar as dimensões da foto. Reabra a imagem antes de revisar.</p>}
    {!readOnly && <>
      <div className="flex flex-wrap items-center gap-1">
        {canSuggest && <button type="button" disabled={!editing || applied} onClick={() => update(suggestion.map(({ x, y }) => ({ x, y })), -1, 'adjust')}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-50">
          {applied ? <><Check {...iconProps} />Sugestão aplicada</> : <><ScanLine {...iconProps} />Usar sugestão</>}
        </button>}
        <IconButton label="Desfazer" disabled={!editing || !before.length} onClick={() => history(false)}><Undo2 {...iconProps} /></IconButton>
        <IconButton label="Refazer" disabled={!editing || !after.length} onClick={() => history(true)}><Redo2 {...iconProps} /></IconButton>
        <button type="button" className={tool} title="Redesenhar" aria-label="Redesenhar" disabled={!editing || (!preview && !points.length)} onClick={() => update([], -1, 'draw')}>
          <Eraser {...iconProps} /><span className="hidden sm:inline">Redesenhar</span>
        </button>
      </div>
      {points.length > 0 && <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-50">
        <IconButton label="Ponto anterior" disabled={!writable} onClick={() => cycle(-1)}><ChevronLeft {...iconProps} /></IconButton>
        <span className="min-w-24 text-center text-sm font-semibold tabular-nums">
          {active < 0 ? 'Selecionar' : 'Ponto '+(active+1)}
        </span>
        <IconButton label="Próximo ponto" disabled={!writable} onClick={() => cycle(1)}><ChevronRight {...iconProps} /></IconButton>
        <button type="button" className={tool+' ml-auto'} disabled={!writable || active < 0} onClick={remove}>
          <Trash2 {...iconProps} />Remover ponto
        </button>
      </div>}
      <div id={id+'-status'} role="status" className="space-y-1 text-sm">
        {message && <p>{message}</p>}
        {active >= 0 && writable && <p className="text-slate-700">Ponto {active+1} · X {align(drawing[active].x)} · Y {align(drawing[active].y)}</p>}
        {problem && <p className="font-semibold text-amber-900">{problem}</p>}
      </div>
      <p className="text-sm text-slate-700">
        {!visible ? 'Mostre o contorno para editar.' : mode === 'pan' ? 'Arraste a foto ampliada. Para voltar à edição, escolha Desenhar ou Ajustar.' :
          mode === 'adjust' ? 'Arraste os pontos ou toque junto à borda para inserir outro ponto no segmento mais próximo.' :
          preview ? 'Confira a linha amarela. Use a sugestão para ajustar os pontos ou toque na foto para começar à mão.' :
          'Toque ao redor da região, em ordem. A linha se fecha com três pontos. Continue marcando ou escolha Ajustar.'}
      </p>
      <details className="text-sm text-slate-700">
        <summary className="cursor-pointer py-2 font-semibold text-indigo-800">Teclado e ampliação</summary>
        <p id={id+'-help'}>Com a foto em foco, use as setas para mover o cursor ou o ponto selecionado. Shift acelera o movimento. Enter marca um ponto. Escape solta a seleção. Use [ e ] para percorrer pontos, Delete para remover e Ctrl+Z para desfazer. Para deslocar a foto ampliada, use “Mover foto” ou as barras de rolagem.</p>
      </details>
    </>}
  </section>;
}
