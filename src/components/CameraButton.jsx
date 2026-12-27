import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';

const GuidedCamera = lazy(() => import('./GuidedCamera'));

function CameraDialog({ previousId, close, capture }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label="Câmera guiada" className="w-[calc(100%-1rem)] m-auto rounded-2xl bg-white p-4 sm:p-6 max-w-xl max-h-[96dvh] overflow-y-auto shadow-2xl backdrop:bg-slate-950/70"
    onCancel={e => { e.preventDefault(); close(); }}>
    <Suspense fallback={<p role="status">Preparando a câmera…</p>}>
      <GuidedCamera previousId={previousId} onCancel={close} onCapture={capture} />
    </Suspense>
  </dialog>;
}

export default function CameraButton({ previousId = null, onCapture, disabled }) {
  const [open,setOpen] = useState(false);
  const trigger = useRef(null);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return <>
    <button ref={trigger} type="button" disabled={disabled} onClick={() => setOpen(true)} aria-haspopup="dialog"
      className="inline-flex justify-center items-center gap-2 px-4 py-3 min-h-12 rounded-xl font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 disabled:opacity-50">
      <Camera size={20} aria-hidden="true" />Câmera guiada
    </button>
    {open && <CameraDialog previousId={previousId} close={close} capture={file => { close(); onCapture(file); }} />}
  </>;
}
