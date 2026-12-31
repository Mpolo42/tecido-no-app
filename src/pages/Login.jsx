import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Lock, MailCheck } from 'lucide-react';
import { supabase } from '../supabaseClient';
import EmailOtp from '../components/EmailOtp';
import { CreateAccess } from '../components/PortalAccess';
import { loginAddress } from '../../supabase/functions/_shared/portal';

function authMessage(error) {
  if (error?.status === 429 || /rate_limit|too_many/i.test(error?.code || '')) return 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.';
  if (error?.code === 'invalid_credentials') return 'Identificação ou senha incorreta.';
  if (error?.code === 'email_not_confirmed') return 'Confirme seu e-mail antes de entrar.';
  return 'Não foi possível acessar o serviço. Verifique a conexão e tente novamente.';
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const [notice, setNotice] = useState(location.state?.notice);

  function switchMode(next) {
    setPassword('');
    setNotice('');
    setError('');
    setMode(next);
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const address = loginAddress(email);
      if (!address) return setError('Digite o e-mail da equipe ou o identificador de 16 caracteres recebido ao criar sua conta.');
      const { error: loginError } = await supabase.auth.signInWithPassword({ email: address, password });
      if (loginError) throw loginError;
      setPassword('');
      navigate('/admin', { replace: true });
    } catch (requestError) {
      setError(authMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[75vh] flex items-center justify-center bg-slate-50 px-4 py-8 sm:py-12">
      <section aria-labelledby="login-title" className="max-w-md w-full min-w-0 bg-white rounded-3xl p-5 sm:p-8 border-2 border-slate-200 shadow-xl">
        {mode === 'invite' || mode === 'recovery' ? (
          <EmailOtp kind={mode} initialEmail={email.includes('@') ? email.trim() : ''} onBack={() => switchMode('login')} />
        ) : <>
        <Lock aria-hidden="true" className="w-10 h-10 mx-auto mb-4 text-indigo-600" />
        {mode === 'patient' ? <CreateAccess onBack={code => { switchMode('login'); setEmail(code); }} /> : <>
        <h1 id="login-title" className="text-2xl font-extrabold text-center text-slate-900">Entrar no Tecido-NO</h1>
        <p className="text-slate-600 mt-2 mb-6">Use o identificador de paciente ou o e-mail da equipe. O acesso às fotos exige confirmação em duas etapas.</p>
        {error && <p role="alert" className="mb-4 p-3 rounded-xl bg-rose-50 text-rose-800">{error}</p>}
        {notice && <p role="status" className="mb-4 p-3 rounded-xl bg-emerald-50 text-emerald-800">{notice}</p>}
        <form onSubmit={handleSubmit} aria-busy={busy} className="space-y-5">
          <div><label htmlFor="login-email" className="block font-semibold mb-2">Identificador ou e-mail</label><input id="login-email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} className="w-full border-2 border-slate-300 rounded-xl px-4 py-3 focus:outline-indigo-600" /></div>
          <div><label htmlFor="login-password" className="block font-semibold mb-2">Senha</label><input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} className="w-full border-2 border-slate-300 rounded-xl px-4 py-3 focus:outline-indigo-600" /></div>
          <button disabled={busy} type="submit" className="w-full rounded-xl bg-indigo-600 text-white font-bold px-4 py-3 hover:bg-indigo-700 disabled:opacity-60">{busy ? 'Aguarde…' : 'Entrar'}</button>
        </form>
        <button type="button" disabled={busy} onClick={() => switchMode('recovery')} className="mt-2 min-h-11 text-indigo-700 font-semibold underline">Esqueci minha senha</button>
        <div className="mt-3 border-t border-slate-200 pt-5 space-y-3">
          <button type="button" disabled={busy} onClick={() => switchMode('patient')} className="min-h-12 w-full border-2 border-indigo-200 rounded-xl text-indigo-800 font-bold hover:bg-indigo-50">Criar conta de paciente</button>
          <button type="button" disabled={busy} onClick={() => switchMode('invite')} aria-describedby="invite-help" className="min-h-11 w-full rounded-xl inline-flex justify-center items-center gap-2 bg-indigo-50 text-indigo-800 font-semibold hover:bg-indigo-100"><MailCheck aria-hidden="true" size={19} />Tenho um convite</button>
          <p id="invite-help" className="text-center text-sm text-slate-600">Para a equipe com convite por e-mail.</p>
        </div>
        </>}
        </>}
        <p className="mt-4"><Link to="/" className="text-slate-600 underline">Voltar ao início</Link></p>
      </section>
    </div>
  );
}
