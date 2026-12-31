import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, MailCheck, RefreshCw } from 'lucide-react';
import { emailOtp, getAttemptSeconds, getResendSeconds, sendRecovery, verifyEmailCode } from '../lib/emailOtp';

const fieldClass = 'block mt-2 rounded-xl w-full min-w-0 border-2 border-slate-300 px-3 py-3 focus:border-indigo-600';
const primaryClass = 'min-h-12 w-full rounded-xl bg-indigo-600 text-white px-3 py-3 font-bold hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed';
const secondaryClass = 'flex items-center justify-center gap-2 min-h-11 w-full rounded-xl font-semibold text-indigo-700 hover:bg-indigo-50 disabled:text-slate-600 disabled:cursor-not-allowed';

function readLimits() {
  return { resend: getResendSeconds(), attempt: getAttemptSeconds() };
}

export default function EmailOtp({ kind, initialEmail, onBack }) {
  const invite = kind === 'invite';
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(invite);
  const [requested, setRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [limits, setLimits] = useState(readLimits);
  const emailField = useRef(null);
  const otpField = useRef(null);
  const pending = useRef(false);
  const navigate = useNavigate();

  useEffect(() => {
    // Read absolute deadlines again when returning from an email application.
    const refresh = () => {
      const next = readLimits();
      setLimits(prev => prev.resend === next.resend && prev.attempt === next.attempt ? prev : next);
    };
    const timer = window.setInterval(refresh, 1000);
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  useEffect(() => {
    if (checking && emailField.current.value && emailField.current.validity.valid) otpField.current.focus();
    else emailField.current.focus();
  }, [checking]);

  async function run(verify) {
    if (pending.current || !emailField.current.reportValidity()) return;
    if (verify ? limits.attempt > 0 || !/^[0-9]{6}$/.test(code) : invite || limits.resend > 0) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (verify) {
        await verifyEmailCode(email.trim(), code, kind);
        if (otpField.current) navigate('/redefinir-senha', { replace: true });
        else void emailOtp.discard(emailOtp.current());
      } else {
        await sendRecovery(email.trim());
        setRequested(true);
        setChecking(true);
      }
      setCode('');
    } catch (err) {
      if (verify) setCode('');
      setError(err.message);
    } finally {
      setLimits(readLimits());
      pending.current = false;
      setBusy(false);
    }
  }

  const requestLabel = limits.resend > 0
    ? `Reenviar em ${limits.resend} s`
    : checking ? 'Reenviar código' : 'Enviar código';

  return <>
    <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-700">
      <MailCheck aria-hidden="true" size={28} />
    </div>
    <h1 id="login-title" className="text-center text-2xl font-extrabold text-slate-900">
      {invite ? 'Convite para a equipe' : checking ? 'Confirme seu e-mail' : 'Recuperar acesso'}
    </h1>
    <p className="mt-2 mb-5 text-slate-600">
      {invite ? 'Use o e-mail e o código do convite enviado pelo superadministrador.'
        : checking ? 'Digite o código do e-mail de recuperação mais recente.'
        : 'Informe o e-mail da sua conta para receber um código de uso único.'}
    </p>
    {requested && <p role="status" className="mb-4 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950">
      Se houver uma conta para esse e-mail, você receberá um código. Confira também o lixo eletrônico.
    </p>}
    <form aria-busy={busy} onSubmit={event => { event.preventDefault(); run(checking); }} className="space-y-4">
      <div>
        <label htmlFor="otp-email" className="font-semibold">E-mail</label>
        <input ref={emailField} id="otp-email" className={fieldClass} required type="email" autoComplete="email"
          autoCapitalize="none" spellCheck={false} maxLength={254} readOnly={busy} value={email}
          onChange={event => { setEmail(event.target.value); setCode(''); setRequested(false); setError(''); }} />
      </div>
      {checking && <div>
        <label htmlFor="email-otp" className="font-semibold">Código de 6 dígitos</label>
        <input ref={otpField} id="email-otp" type="text" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" minLength={6} maxLength={6} required spellCheck={false} readOnly={busy}
          aria-describedby="otp-help" value={code} placeholder="000000"
          className={`${fieldClass} text-center font-mono text-2xl font-bold tracking-[0.28em] placeholder:text-slate-400`}
          onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
          onPaste={event => {
            const digits = event.clipboardData.getData('text').replace(/[\s-]/g, '');
            if (/^[0-9]{6}$/.test(digits) && !busy) {
              event.preventDefault();
              setCode(digits);
              setError('');
            } else if (!/^[0-9]{1,5}$/.test(digits)) {
              event.preventDefault();
              setCode('');
              setError('Cole somente os 6 dígitos do código.');
            }
          }} />
        <p id="otp-help" className="mt-2 text-sm text-slate-600">O código vale por 10 minutos a partir do envio. Nunca o compartilhe.</p>
      </div>}
      {error && <p role="alert" className="p-3 rounded-xl bg-rose-50 text-rose-800">{error}</p>}
      {checking ? <button type="submit" className={primaryClass} disabled={busy || code.length !== 6 || limits.attempt > 0}>
        {busy ? 'Aguarde…' : limits.attempt > 0 ? `Tente em ${limits.attempt} s` : 'Confirmar código'}
      </button> : <button type="submit" className={primaryClass} disabled={busy || limits.resend > 0}>
        {busy ? 'Enviando…' : requestLabel}
      </button>}
    </form>
    {invite ? <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
      Se o código expirou ou não chegou, confira o lixo eletrônico e peça um novo convite ao superadministrador. Se já confirmou o código, use “Esqueci minha senha”.
    </p> : checking ? (
      <button type="button" disabled={busy || limits.resend > 0} className={`mt-2 ${secondaryClass}`} onClick={() => run(false)}>
        <RefreshCw aria-hidden="true" size={16} />{requestLabel}
      </button>
    ) : <>
      <button type="button" disabled={busy} className={`mt-2 ${secondaryClass}`} onClick={() => { setChecking(true); setError(''); }}>Já tenho um código</button>
      <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
        Se você entra com identificador de paciente, confirme sua identidade com a equipe e peça outro convite.
      </p>
    </>}
    <button type="button" disabled={busy} className="mt-3 min-h-11 inline-flex gap-2 items-center text-indigo-700 underline" onClick={onBack}>
      <ArrowLeft aria-hidden="true" size={16} />Voltar para o login
    </button>
  </>;
}
