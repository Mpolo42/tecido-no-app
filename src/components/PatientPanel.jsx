import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { supabase } from '../supabaseClient';
import FootChat from './FootChat';
import PhotoHistory from './PhotoHistory';

export default function PatientPanel({ id, onSignOut, exitError }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    let live = true;
    async function verify() {
      try {
        const { data, error } = await supabase.rpc('my_portal');
        if (live && (error || data?.patient_id !== id)) setBlocked(true);
      } catch { if (live) setBlocked(true); }
    }
    const timer = setInterval(verify, 60_000);
    window.addEventListener('focus', verify);
    return () => { live = false; clearInterval(timer); window.removeEventListener('focus', verify); };
  }, [id]);
  return <section className="max-w-3xl mx-auto px-4 py-6 sm:py-10">
    <header className="flex flex-wrap justify-between items-center gap-3 mb-6">
      <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950">Meu acompanhamento</h1>
      <div className="flex flex-wrap gap-2">
        {!blocked && <FootChat />}
        <button onClick={onSignOut} className="inline-flex items-center gap-2 px-3 py-2 min-h-11 rounded-xl border border-slate-300 font-semibold"><LogOut size={18} aria-hidden="true" />Sair</button>
      </div>
    </header>
    {exitError && <p role="alert" className="mb-3 text-rose-800">{exitError}</p>}
    {blocked ? <p role="alert">Não foi possível confirmar o vínculo. Entre novamente ou procure a equipe.</p> :
      <div className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-7 shadow-sm">
        <PhotoHistory key={id} id={id} />
      </div>}
  </section>;
}
