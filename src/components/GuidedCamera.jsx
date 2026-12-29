import { useEffect, useId, useRef, useState } from 'react';
import { Camera, SwitchCamera } from 'lucide-react';
import { cameraConstraints, cameraError, cameraHint, capturePhoto, releaseCamera } from '../lib/guidedCamera';
import { portalRequest } from '../lib/portal';

const secondary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const initialHint = 'Centralize uma única ferida. Deixe a pele ao redor visível.';

function PreviousPhoto({ previousId, active, onHide }) {
  const [src, setSrc] = useState('');
  const [opacity, setOpacity] = useState(35);
  const [error, setError] = useState(false);
  useEffect(() => {
    let url;
    const request = new AbortController();
    const stop = () => {
      request.abort();
      if (url) { URL.revokeObjectURL(url); url = null; }
    };
    const signal = active.current?.signal;
    if (!signal || signal.aborted) return;
    signal.addEventListener('abort', stop, { once: true });
    portalRequest({ action: 'view', photoId: previousId }, request.signal)
      .then(blob => {
        if (request.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => { if (!request.signal.aborted) setError(true); });
    return () => { signal.removeEventListener('abort', stop); stop(); };
  }, [previousId, active]);
  return <>
    {src && !error && <img alt="Foto anterior sobreposta apenas para alinhar" src={src} onError={() => setError(true)}
      className="pointer-events-none absolute inset-0 h-full w-full object-contain" style={{ opacity: opacity / 100 }} />}
    <div className="absolute top-full left-1/2 mt-3 w-full min-w-48 -translate-x-1/2 text-center text-sm">
      {error ? <p role="alert">Foto anterior indisponível. Continue sem ela.</p> :
        src ? <label className="block font-semibold">Opacidade da foto anterior
          <input type="range" min={10} max={75} value={opacity} onChange={e => setOpacity(Number(e.target.value))}
            aria-valuetext={opacity + '%'} className="block h-10 w-full cursor-pointer accent-indigo-700" />
        </label> : <p role="status">Abrindo foto anterior…</p>}
    </div>
    {error && <button type="button" onClick={onHide} className="absolute inset-x-2 bottom-2 min-h-11 rounded-lg bg-white px-2 text-sm font-bold text-indigo-800">Continuar sem sobreposição</button>}
  </>;
}

function LiveCamera({ previousId, onCapture, onCancel, facing, restart }) {
  const id = useId();
  const video = useRef(null);
  const active = useRef(null);
  const takingPhoto = useRef(false);
  const [ratio, setRatio] = useState(null);
  const [failed, setFailed] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [hint, setHint] = useState(initialHint);

  useEffect(() => {
    const player = video.current;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let stream;
    let timer;
    const sample = document.createElement('canvas');
    sample.width = sample.height = 96;
    const context = sample.getContext('2d', { willReadFrequently: true });
    const stop = () => {
      clearInterval(timer);
      releaseCamera(player, stream);
      sample.width = sample.height = 0;
    };
    signal.addEventListener('abort', stop, { once: true });
    function fail(message) {
      if (signal.aborted) return;
      controller.abort();
      setFailed(message);
    }
    function pause() {
      if (document.hidden) fail('A câmera foi desligada ao sair desta tela. Toque em “Tentar novamente” para voltar.');
    }
    document.addEventListener('visibilitychange', pause, { signal });
    window.addEventListener('pagehide', () => fail('A câmera foi desligada para proteger sua privacidade.'), { signal });
    function updateRatio() {
      if (player.videoWidth && player.videoHeight && player.readyState >= 2 && !signal.aborted) {
        setRatio(player.videoWidth / player.videoHeight);
      }
    }
    function assess() {
      if (!context || player.readyState < 2 || signal.aborted) return;
      const w = player.videoWidth, h = player.videoHeight, side = Math.round(Math.min(w, h) * 0.64);
      if (!side) return;
      try {
        context.drawImage(player, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 96, 96);
        setHint(cameraHint(context.getImageData(0, 0, 96, 96)));
        context.clearRect(0, 0, 96, 96);
      } catch { clearInterval(timer); }
    }
    async function open() {
      // Ignore the discarded initial mount in development StrictMode.
      await Promise.resolve();
      if (signal.aborted) return;
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
        fail('A câmera não está disponível neste navegador. Use uma conexão segura ou escolha uma foto do aparelho.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(facing));
        if (signal.aborted) { stop(); return; }
        if (document.hidden) { pause(); return; }
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState === 'ended') throw new Error();
        track.addEventListener('ended', () => fail('A câmera foi desconectada. Tente novamente.'), { signal });
        player.addEventListener('resize', updateRatio, { signal });
        player.addEventListener('loadeddata', updateRatio, { signal });
        player.addEventListener('error', () => fail('A câmera não conseguiu exibir a imagem.'), { signal });
        player.srcObject = stream;
        await player.play();
        if (signal.aborted) return;
        updateRatio();
        timer = window.setInterval(assess, 900);
        assess();
      } catch (err) { fail(cameraError(err)); }
    }
    open();
    return () => controller.abort();
  }, [facing]);

  function cancel() {
    active.current?.abort();
    onCancel();
  }

  async function takePhoto() {
    const controller = active.current;
    if (!controller || controller.signal.aborted || !ratio || takingPhoto.current) return;
    takingPhoto.current = true;
    setBusy(true); setPreviewError('');
    let file;
    try {
      file = await capturePhoto(video.current, controller.signal);
    } catch {
      if (!controller.signal.aborted) {
        takingPhoto.current = false;
        setBusy(false);
        setPreviewError('Não foi possível tirar a foto. Tente novamente ou escolha um arquivo.');
      }
      return;
    }
    if (controller.signal.aborted) return;
    controller.abort();
    onCapture(file);
  }

  return <section aria-labelledby={id} className="space-y-3 text-slate-800">
    <h3 id={id} className="text-xl font-extrabold text-slate-950">Câmera guiada</h3>
    {failed ? <>
      <p role="alert" className="rounded-xl bg-amber-50 p-3 text-amber-950">{failed}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondary} onClick={() => restart(facing)}>Tentar novamente</button>
        <button type="button" className={secondary} onClick={cancel}>Voltar para escolher arquivo</button>
      </div>
    </> : <>
      <p className="text-sm">Fotografe de frente, sem zoom. Mantenha a mesma distância, o ângulo e a iluminação da foto anterior. Enquadre a mesma região do pé e evite rostos ou documentos.</p>
      <div className={overlay ? 'pb-20' : ''}>
        <div className="relative mx-auto rounded-xl bg-slate-950" style={{ width: ratio ? 'min(100%, ' + (48 * ratio) + 'dvh)' : '100%', aspectRatio: ratio || 4 / 3 }}>
          <video ref={video} autoPlay playsInline muted aria-label="Imagem ao vivo da câmera" className="absolute inset-0 w-full h-full object-contain rounded-xl" />
          {overlay && previousId && <PreviousPhoto key={previousId} previousId={previousId} active={active} onHide={() => setOverlay(false)} />}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="absolute inset-[7%] rounded-xl border border-white/60" />
            <div style={{ width: ratio > 1 ? 55 / ratio + '%' : '55%' }} className="aspect-square rounded-full border-2 border-dashed border-white shadow-[0_0_0_1px_#0f172a88] grid place-items-center">
              <span className="block h-2 w-2 rounded-full border border-white bg-slate-900/40" />
            </div>
          </div>
        </div>
      </div>
      {!ratio ? <p role="status">Abrindo câmera… Se o navegador pedir permissão, permita o acesso à câmera para fotografar.</p> :
        <p className="text-sm font-semibold text-indigo-900">{hint}</p>}
      {previewError && <p role="alert" className="text-rose-800">{previewError}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!ratio || busy} onClick={takePhoto} className="inline-flex items-center justify-center min-h-12 gap-2 rounded-xl bg-indigo-700 px-4 py-3 font-bold text-white hover:bg-indigo-800 disabled:opacity-50">
          <Camera aria-hidden="true" size={20} />{busy ? 'Preparando…' : 'Tirar foto'}
        </button>
        <button type="button" onClick={cancel} className={secondary}>Cancelar</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!ratio || busy} className={secondary} onClick={() => {
          active.current?.abort();
          restart(facing === 'environment' ? 'user' : 'environment');
        }}><SwitchCamera aria-hidden="true" size={18} />Alternar câmera</button>
        {previousId && <button type="button" disabled={!ratio || busy} aria-pressed={overlay} className={secondary} onClick={() => setOverlay(v => !v)}>
          {overlay ? 'Ocultar foto anterior' : 'Sobrepor foto anterior'}
        </button>}
      </div>
      {overlay && <p className="text-sm">Alinhe os pontos fixos da pele ao redor da ferida. O contorno de referência e a imagem anterior não aparecem na nova foto.</p>}
      <p className="text-sm text-slate-700">Centralize uma única ferida no círculo e mantenha a pele ao redor visível. Se usar o marcador de 2 cm, deixe-o inteiro ao lado, no mesmo plano e sem tocar na ferida. Não retire curativos para fotografar.</p>
      <p className="text-sm font-semibold">Confira a prévia e os avisos de enquadramento antes de enviar. A câmera não grava áudio.</p>
    </>}
  </section>;
}

export default function GuidedCamera({ previousId = null, onCapture, onCancel }) {
  const [attempt, setAttempt] = useState({ facing: 'environment', count: 0 });
  return <LiveCamera key={attempt.count} previousId={previousId} onCapture={onCapture} onCancel={onCancel}
    facing={attempt.facing} restart={facing => setAttempt(current => ({ facing, count: current.count + 1 }))} />;
}
