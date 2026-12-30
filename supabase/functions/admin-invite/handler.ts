import type * as runtime from '../_shared/runtime.ts';
import { readJsonLimited } from '../_shared/security.js';
import { normalizeAdminEmail } from './email.js';

const redirectTo = 'https://tecido-no-app-inky.vercel.app/redefinir-senha';

// Return only an HTTP status. Never echo a provider message, identity or token.
export async function handleAdminInvite(
  req: Request,
  userClient: typeof runtime.userClient,
  serviceClient: typeof runtime.serviceClient,
): Promise<number> {
  if (req.method !== 'POST') return 405;
  const token = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') || '')?.[1];
  if (!token) return 401;
  const body = await readJsonLimited(req, 1024).catch(() => null);
  const email = normalizeAdminEmail(body?.email);
  if (!email || Object.keys(body).length !== 1) return 400;

  const user = userClient(req);
  const { data: identity, error: authError } = await user.auth.getUser(token);
  if (authError || !identity?.user?.id) return 401;
  const { data, error: claimsError } = await user.auth.getClaims(token);
  if (claimsError || data?.claims?.aal !== 'aal2' || data.claims.sub !== identity.user.id) return 403;

  // The caller's JWT, never the service key, must pass the live superadmin
  // check, target eligibility and rate limits before a delivery is attempted.
  const { data: attempt, error } = await user.rpc('admin_invite_start', { p_email: email });
  if (error) return error.code === '42501' ? 403 : 503;
  if (!attempt) return 409;
  if (typeof attempt !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attempt)) return 503;

  const admin = serviceClient();
  let sent = false;
  try {
    // An invitation verifies the address only. Granting access is a separate,
    // explicit decision by the superadministrator after email confirmation.
    const result = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
    sent = !result.error && Boolean(result.data?.user?.id);
  } catch {
    // A transport failure also needs a recorded outcome.
  }
  const finish = await admin.rpc('admin_invite_finish', { p_attempt: attempt, p_success: sent });
  if (finish.error || finish.data !== true) return 503;
  return sent ? 200 : 502;
}
