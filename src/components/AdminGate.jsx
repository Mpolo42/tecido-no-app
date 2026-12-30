import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import MfaChallenge from './MfaChallenge';

const PatientPanel = lazy(() => import('./PatientPanel'));
const TrainingCenter = lazy(() => import('../pages/TrainingCenter'));

export default function AdminGate({ session, children }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [exitError, setExitError] = useState('');
  const token = session?.access_token;

  useEffect(() => {
    if (!token) return;
    let active = true;
    async function checkAccess() {
      try {
        const { data: allowed, error } = await supabase.rpc('admin_access');
        if (error) throw error;
        let patientId, reviewer = false;
        if (allowed !== true) {
          const { data, error: portalError } = await supabase.rpc('my_portal');
          if (portalError) throw portalError;
          if (!data?.approved && !data?.login) {
            const role = await supabase.rpc('training_access');
            if (role.error) throw role.error;
            reviewer = role.data === true;
          }
          if (!data?.approved && !reviewer) {
            if (active) setResult({ token, phase: data?.login ? 'pending' : 'denied', login: data?.login });
            return;
          }
          patientId = data?.patient_id;
        }
        const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        if (active) setResult({ token, patientId, phase: assurance?.currentLevel !== 'aal2' ? 'mfa' : allowed === true ? 'ready' : reviewer ? 'reviewer' : patientId ? 'patient' : 'denied' });
      } catch {
        if (active) setResult({ token, phase: 'error' });
      }
    }
    checkAccess();
    return () => { active = false; };
  }, [token, attempt]);

  // RLS checks every new request. Also dismiss already rendered records when
  // a revoked administrator returns to this tab or keeps the panel open.
  useEffect(() => {
    if (!token || result?.token !== token || result?.phase !== 'ready') return;
    let active = true;
    let checking = false;
    const verify = async () => {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const { data, error } = await supabase.rpc('admin_access').abortSignal(AbortSignal.timeout(10000));
        if (error) throw error;
        if (active && data !== true) setResult({ token, phase: 'denied' });
      } catch {
        if (active) setResult({ token, phase: 'error' });
      } finally { checking = false; }
    };
    const interval = window.setInterval(verify, 30000);
    document.addEventListener('visibilitychange', verify);
    window.addEventListener('focus', verify);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', verify);
      window.removeEventListener('focus', verify);
    };
  }, [token, result]);

  const signOut = async () => {
    setExitError('');
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setExitError('Não foi possível sair. Verifique sua conexão e tente novamente.');
    }
  };

  if (!session) return <Navigate to="/login" replace />;
  if (!result || result.token !== token) return <p role="status" className="text-center p-12">Verificando acesso…</p>;
  if (result.phase === 'reviewer') return <Suspense fallback={<p role="status">Abrindo a fila de pesquisa…</p>}><TrainingCenter admin={false} onBack={signOut} exitError={exitError} /></Suspense>;
  if (result.phase === 'patient') return <Suspense fallback={<p role="status" className="p-12 text-center">Abrindo acompanhamento…</p>}><PatientPanel key={result.patientId} id={result.patientId} onSignOut={signOut} exitError={exitError} /></Suspense>;
  if (result.phase === 'pending') return <section className="max-w-lg mx-auto bg-white rounded-2xl p-6 my-10">
    <h1 className="text-2xl font-bold">Aguardando aprovação da equipe</h1>
    <p className="my-4">Confirme seu identificador <strong className="font-mono break-all">{result.login}</strong> diretamente com a equipe. Após a aprovação, configure o autenticador para abrir seu acompanhamento.</p>
    <button onClick={() => { setResult(null); setAttempt(v => v + 1); }} className="rounded-xl p-3 bg-indigo-700 text-white">Verificar aprovação</button>
    <button onClick={signOut} className="p-3 underline">Sair da conta</button>
    {exitError && <p role="alert">{exitError}</p>}
  </section>;
  if (result.phase === 'ready') return children;
  if (result.phase === 'mfa') return <><MfaChallenge onVerified={() => { setResult(null); setAttempt((value) => value + 1); }} onSignOut={signOut} />{exitError && <p role="alert" className="text-center text-rose-700">{exitError}</p>}</>;
  return (
    <main className="max-w-lg mx-auto p-8 my-10 bg-white rounded-2xl border border-slate-200">
      <h1 className="text-2xl font-bold">{result.phase === 'denied' ? 'Acesso não autorizado' : 'Não foi possível verificar o acesso'}</h1>
      <p className="my-4">{result.phase === 'denied' ? 'Não há vínculo ativo para esta conta. Entre em contato com a equipe para solicitar um novo convite.' : 'Os dados permanecem protegidos. Verifique sua conexão e tente novamente.'}</p>
      {exitError && <p role="alert" className="text-rose-700">{exitError}</p>}
      {result.phase === 'error' && <button onClick={() => { setResult(null); setAttempt((value) => value + 1); }} className="rounded-xl px-4 py-3 bg-indigo-600 text-white mr-3">Tentar novamente</button>}
      <button onClick={signOut} className="rounded-xl px-4 py-3 border border-slate-300">Sair da conta</button>
    </main>
  );
}
