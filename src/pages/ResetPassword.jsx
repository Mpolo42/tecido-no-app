import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import MfaChallenge from '../components/MfaChallenge';
import { newPasswordError, PASSWORD_HINT } from '../lib/password';
import { emailOtp } from '../lib/emailOtp';

export default function ResetPassword() {
  // The dashboard session and an old password URL are never proof of an OTP.
  const [flow] = useState(emailOtp.current);
  const invited = flow?.kind === 'invite';
  const [phase, setPhase] = useState('loading');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    emailOtp.passwordPhase(flow).then(next => {
      if (active) setPhase(next);
    }).catch(() => { if (active) setPhase('invalid'); });
    const timer = flow && setTimeout(() => setPhase('invalid'), Math.max(0, flow.until - Date.now()));
    return () => { active = false; clearTimeout(timer); };
  }, [flow, attempt]);

  function cancel() {
    void emailOtp.discard(flow);
    navigate('/login', { replace: true });
  }

  const submit = async (event) => {
    event.preventDefault();
    if (submitting.current) return;
    setError('');
    const problem = newPasswordError(password, confirmation);
    if (problem) { setError(problem); return; }
    submitting.current = true;
    setBusy(true);
    try {
      const next = await emailOtp.passwordPhase(flow);
      if (next !== 'ready') { setPhase(next); return; }
      const { error: updateError } = await flow.auth.updateUser({ password });
      if (updateError) throw updateError;
      setPassword(''); setConfirmation('');
      await emailOtp.discard(flow);
      navigate('/login', { replace: true, state: { notice: invited
        ? 'Senha criada. Avise o superadministrador para liberar seu acesso. Você configurará o segundo fator ao entrar.'
        : 'Senha atualizada. Entre novamente com a nova senha.' } });
    } catch (updateError) {
      setError(updateError?.code === 'same_password' ? 'Escolha uma senha diferente da senha atual.' : updateError?.code === 'weak_password' ? PASSWORD_HINT : 'Não foi possível atualizar a senha. Confira a conexão ou solicite um novo código.');
    } finally { submitting.current = false; setBusy(false); }
  };

  if (phase === 'mfa') return <MfaChallenge auth={flow.auth} verifyOnly onSignOut={cancel}
    onVerified={() => { setPhase('loading'); setAttempt(value => value + 1); }} />;
  return <section className="max-w-lg mx-auto my-12 p-6 sm:p-8 bg-white rounded-3xl border border-slate-200">
    <h1 className="text-2xl font-bold mb-5">{invited ? 'Criar senha da equipe' : 'Redefinir senha'}</h1>
    {phase === 'loading' ? <p role="status">Confirmando acesso…</p> : phase === 'invalid' ? <>
      <p role="alert">A verificação expirou ou não está disponível. Se já confirmou o e-mail, use “Esqueci minha senha” na tela de entrada. Para um convite ainda não confirmado, procure o superadministrador.</p>
      <Link to="/login" className="block mt-5 underline text-indigo-700">Ir para a página de acesso</Link>
    </> : <>
      {invited && <p className="mb-4 text-slate-700">Crie a senha de <strong className="break-all">{flow.email}</strong>. O superadministrador precisa liberar o acesso ao painel depois que você confirmar o e-mail.</p>}
      <p id="password-hint" className="mb-5 text-slate-600">{PASSWORD_HINT} Prefira uma senha exclusiva de 12 caracteres.</p>
      {error && <p role="alert" className="mb-4 p-3 bg-rose-50 text-rose-800 rounded-xl">{error}</p>}
      <form onSubmit={submit} aria-busy={busy} className="space-y-5">
        <div><label htmlFor="new-password" className="block font-semibold mb-2">Nova senha</label><input id="new-password" type="password" autoComplete="new-password" aria-describedby="password-hint" required value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} className="w-full px-4 py-3 border-2 rounded-xl" /></div>
        <div><label htmlFor="confirm-password" className="block font-semibold mb-2">Confirme a nova senha</label><input id="confirm-password" type="password" autoComplete="new-password" aria-describedby="password-hint" required value={confirmation} disabled={busy} onChange={(event) => setConfirmation(event.target.value)} className="w-full px-4 py-3 border-2 rounded-xl" /></div>
        <button type="submit" disabled={busy} className="w-full bg-indigo-600 text-white font-bold rounded-xl px-4 py-3 disabled:opacity-60">{busy ? 'Salvando…' : 'Salvar nova senha'}</button>
      </form>
      <button type="button" className="mt-4 min-h-11 text-indigo-700 underline" onClick={cancel} disabled={busy}>Cancelar</button>
    </>}
  </section>;
}
