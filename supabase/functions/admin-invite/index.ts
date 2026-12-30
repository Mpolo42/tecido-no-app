import { cors, HttpError, json, serviceClient, userClient } from '../_shared/runtime.ts';
import { handleAdminInvite } from './handler.ts';

Deno.serve(async (req) => {
  let headers: Record<string, string> = {};
  try {
    headers = cors(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const status = await handleAdminInvite(req, userClient, serviceClient);
    return json(status === 200 ? { ok: true } : { ok: false, message: 'Não foi possível confirmar o convite.' }, status, headers);
  } catch (error) {
    return json({ ok: false, message: 'Não foi possível confirmar o convite.' },
      error instanceof HttpError ? error.status : 503, headers);
  }
});
