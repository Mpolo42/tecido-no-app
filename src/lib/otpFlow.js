import { normalizeAdminEmail } from '../../supabase/functions/admin-invite/email.js';

const MINUTE = 60_000;
const WINDOW = 5 * MINUTE;
const INVALID = 'Código inválido ou expirado. Confira o e-mail e o código mais recente.';
const LIMITED = 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.';
const UNAVAILABLE = 'Não foi possível acessar o serviço. Verifique sua conexão e tente novamente.';
const RESEND = 'Aguarde 60 segundos antes de solicitar outro código.';

// A local guard against accidental repeat actions. GoTrue enforces the
// actual expiry, single use, email cooldown and IP verification limits.
export function createOtpFlow({ createAuth, now = Date.now, storage = () => window.localStorage,
  origin = () => window.location.origin }) {
  let busy = false;
  let active = null;
  const memory = {};
  const prefix = 'tecido-no.otp.';
  function read(key) {
    try {
      const value = Number(storage().getItem(prefix + key));
      return Number.isSafeInteger(value) && value > 0 ? value : 0;
    } catch { return memory[key] || 0; }
  }
  function write(key, value) {
    memory[key] = value;
    try { storage().setItem(prefix + key, String(value)); } catch { /* Storage may be disabled. */ }
  }
  function remaining(key, duration) {
    const ms = read(key) - now();
    return ms > 0 && ms <= duration ? Math.ceil(ms / 1000) : 0;
  }
  const getResendSeconds = () => remaining('resend', MINUTE);
  const getAttemptSeconds = () => remaining('locked', WINDOW);
  function recordFailure(throttled) {
    const count = remaining('window', WINDOW) ? read('count') + 1 : 1;
    if (count === 1) write('window', now() + WINDOW);
    write('count', count);
    if (count >= 5 || throttled) write('locked', now() + WINDOW);
  }

  async function release(auth, signedIn) {
    if (!auth) return;
    try { if (signedIn) await auth.signOut({ scope: 'local' }); }
    catch { /* Discard the in-memory client even if the network is offline. */ }
    finally { await auth.dispose().catch(() => {}); }
  }
  async function discard(flow) {
    if (!flow || flow !== active) return;
    active = null;
    clearTimeout(flow.timer);
    await release(flow.auth, true);
  }
  function current() {
    return active && now() < active.until ? active : null;
  }

  async function sendRecovery(address) {
    const email = normalizeAdminEmail(address);
    if (!email) throw new Error('Informe um e-mail válido. Para acesso por identificador, procure a equipe.');
    if (busy || getResendSeconds()) throw new Error(RESEND);
    busy = true;
    let auth;
    try {
      auth = createAuth();
      const { error } = await auth.resetPasswordForEmail(email, {
        redirectTo: origin() + '/redefinir-senha',
      });
      // Give the same neutral response for an unknown email and for a
      // per-recipient throttle. Never show the provider's account details.
      if (error && !['user_not_found', 'over_email_send_rate_limit'].includes(error.code)) {
        if (error.status === 429) {
          write('resend', now() + MINUTE);
          throw new Error(LIMITED);
        }
        throw new Error(UNAVAILABLE);
      }
      write('resend', now() + MINUTE);
    } catch {
      throw new Error(getResendSeconds() ? LIMITED : UNAVAILABLE);
    } finally {
      busy = false;
      await release(auth, false);
    }
  }

  async function verifyEmailCode(address, code, kind) {
    const email = normalizeAdminEmail(address);
    if (!email || typeof code !== 'string' || !/^[0-9]{6}$/.test(code) ||
        !['recovery', 'invite'].includes(kind)) throw new Error(INVALID);
    if (busy || getAttemptSeconds()) throw new Error(LIMITED);
    busy = true;
    let auth;
    let signedIn = false;
    let failureMessage = UNAVAILABLE;
    try {
      await discard(active);
      auth = createAuth();
      const { data, error } = await auth.verifyOtp({ type: kind, email, token: code });
      const user = data?.session?.user;
      signedIn = Boolean(data?.session);
      if (error && (!error.status || error.status >= 500)) throw new Error(UNAVAILABLE);
      if (error || !user?.id || !user.email_confirmed_at || user.email?.toLowerCase() !== email ||
          user.id !== data.user?.id || (kind === 'invite' && !user.invited_at)) {
        recordFailure(error?.status === 429);
        failureMessage = getAttemptSeconds() ? LIMITED : INVALID;
        throw new Error(failureMessage);
      }
      write('count', 0);
      write('window', 0);
      const flow = { auth, kind, email, id: user.id, until: now() + 10 * MINUTE };
      flow.timer = setTimeout(() => { void discard(flow); }, 10 * MINUTE);
      active = flow;
    } catch {
      await release(auth, signedIn);
      throw new Error(failureMessage);
    } finally { busy = false; }
  }

  async function passwordPhase(flow) {
    if (!flow || current() !== flow) return 'invalid';
    const { data, error } = await flow.auth.getSession();
    const user = data?.session?.user;
    if (error || !data?.session?.access_token || user?.id !== flow.id ||
        user.email?.toLowerCase() !== flow.email) return 'invalid';
    // Ask Auth for the current verified factors, including enrollments
    // completed in a different tab since this code was confirmed.
    const { data: aal, error: failure } = await flow.auth.mfa.getAuthenticatorAssuranceLevel(data.session.access_token);
    if (failure || current() !== flow || !['aal1', 'aal2'].includes(aal?.currentLevel) ||
        !['aal1', 'aal2'].includes(aal.nextLevel)) return 'invalid';
    return aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2' ? 'mfa' : 'ready';
  }
  return { sendRecovery, verifyEmailCode, getResendSeconds, getAttemptSeconds, current, discard, passwordPhase };
}
