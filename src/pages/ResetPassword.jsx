import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import MfaChallenge from '../components/MfaChallenge';
import { newPasswordError, PASSWORD_HINT } from '../lib/password';

// Auth clears the fragment when it consumes the session. Retain only a UI
// hint, never the tokens, and don't reuse an open session on an expired link.
function readLinkKind(location) {
  if (location.pathname !== '/redefinir-senha') return 'recovery';
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  if ([hash, query].some(params => params.has('error') || params.has('error_code'))) return 'invalid';
  if (hash.get('type') !== 'invite') return 'recovery';
  return hash.get('access_token') && hash.get('refresh_token') ? 'invite' : 'invalid';
}
const initialKind = readLinkKind(window.location);
const invited = initialKind === 'invite';

export default function ResetPassword() {
  const [phase, setPhase] = useState('loading');
  const [account, setAccount] = useState(null);
  const firstAccount = useRef(null);
  const invalidLink = readLinkKind(useLocation()) === 'invalid' || initialKind === 'invalid';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    async function checkSession() {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (!active) return;
        if (sessionError || !data.session || invalidLink || (invited && !data.session.user.invited_at)
          || (firstAccount.current && firstAccount.current !== data.session.user.id)) {
          setPhase('invalid');
          return;
        }
        firstAccount.current = data.session.user.id;
        const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        if (active) {
          setAccount({ id: data.session.user.id, email: data.session.user.email });
          setPhase(assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2' ? 'mfa' : 'ready');
        }
      } catch { if (active) setPhase('invalid'); }
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      // Keep async auth calls outside the synchronous auth-state callback.
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN' || event === 'MFA_CHALLENGE_VERIFIED') setAttempt((value) => value + 1);
      if (event === 'SIGNED_OUT') setPhase('invalid');
    });
    checkSession();
    return () => { active = false; subscription.unsubscribe(); };
  }, [attempt, invalidLink]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const problem = newPasswordError(password, confirmation);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !account?.id || data.session?.user?.id !== account.id) { setPhase('invalid'); return; }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword(''); setConfirmation('');
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
      if (signOutError) { setPhase('done'); return; }
      navigate('/login', { replace: true, state: { notice: invited
        ? 'Senha criada. Avise o superadministrador para liberar seu acesso. Você configurará o segundo fator ao entrar.'
        : 'Senha atualizada. Entre novamente com a nova senha.' } });
    } catch (updateError) {
      setError(updateError?.code === 'same_password' ? 'Escolha uma senha diferente da senha atual.' : updateError?.code === 'weak_password' ? PASSWORD_HINT : 'Não foi possível atualizar a senha. O link pode ter expirado. Solicite outro ou tente novamente.');
    } finally { setBusy(false); }
  };

  if (phase === 'mfa') return <MfaChallenge onVerified={() => { setPhase('loading'); setAttempt((value) => value + 1); }} />;
  return <main className="max-w-lg mx-auto my-12 p-6 sm:p-8 bg-white rounded-3xl border border-slate-200">
    <h1 className="text-2xl font-bold mb-5">{invited ? 'Criar senha da equipe' : 'Redefinir senha'}</h1>
    {phase === 'loading' ? <p role="status">Verificando link…</p> : phase === 'invalid' ? <><p role="alert">Este link não está disponível ou expirou. Se recebeu um convite, peça um novo à equipe. Para recuperar a senha, solicite outro link na página de acesso.</p><Link to="/login" className="block mt-5 underline text-indigo-700">Ir para a página de acesso</Link></> : phase === 'done' ? <p role="status">Sua senha foi atualizada. Para sua segurança, saia da conta e entre novamente com a nova senha.</p> : <>
      {invited && <p className="mb-4 text-slate-700">Crie a senha de <strong className="break-all">{account?.email}</strong>. O superadministrador precisa liberar o acesso ao painel depois que você confirmar o e-mail.</p>}
      <p id="password-hint" className="mb-5 text-slate-600">{PASSWORD_HINT} Prefira uma senha exclusiva de 12 caracteres.</p>
      {error && <p role="alert" className="mb-4 p-3 bg-rose-50 text-rose-800 rounded-xl">{error}</p>}
      <form onSubmit={submit} aria-busy={busy} className="space-y-5">
        <div><label htmlFor="new-password" className="block font-semibold mb-2">Nova senha</label><input id="new-password" type="password" autoComplete="new-password" aria-describedby="password-hint" required value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} className="w-full px-4 py-3 border-2 rounded-xl" /></div>
        <div><label htmlFor="confirm-password" className="block font-semibold mb-2">Confirme a nova senha</label><input id="confirm-password" type="password" autoComplete="new-password" aria-describedby="password-hint" required value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} className="w-full px-4 py-3 border-2 rounded-xl" /></div>
        <button type="submit" disabled={busy} className="w-full bg-indigo-600 text-white font-bold rounded-xl px-4 py-3 disabled:opacity-60">{busy ? 'Salvando…' : 'Salvar nova senha'}</button>
      </form>
    </>}
  </main>;
}
