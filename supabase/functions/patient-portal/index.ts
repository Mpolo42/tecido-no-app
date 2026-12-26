import { readJsonLimited, validPatientId } from '../_shared/security.js';
import { validInvitation, loginAddress, validPortalPassword, validCaptureDate } from '../_shared/portal.js';
import { decodePhoto } from '../_shared/image.js';
import { cors, HttpError, json, serviceClient, userClient } from '../_shared/runtime.ts';

async function register(invitation: unknown, password: unknown) {
  if (!validInvitation(invitation) || typeof password !== 'string' || !validPortalPassword(password))
    throw new HttpError(400, 'Confira o convite e os requisitos da senha.');
  const admin = serviceClient();
  const { data: revision, error } = await admin.rpc('consume_portal_invite', { p_invite: invitation });
  if (error) throw new HttpError(503, 'Não foi possível validar o convite.');
  if (!revision) throw new HttpError(400, 'Convite inválido, vencido ou já utilizado. Procure a equipe.');
  const login = Array.from(crypto.getRandomValues(new Uint8Array(8)), x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  // The non-deliverable alias is internal to Auth. No user-provided email is confirmed.
  const { data, error: createError } = await admin.auth.admin.createUser({
    email: loginAddress(login), password, email_confirm: true,
  });
  const failure = new HttpError(409, 'Não foi possível concluir. Solicite um novo convite à equipe.');
  if (createError || !data.user) throw failure;
  const { data: linked, error: linkError } = await admin.rpc('finish_portal_signup', {
    p_revision: revision, p_user: data.user.id, p_login: login,
  });
  // Never delete an identity on an ambiguous commit. Without approval it has no access.
  if (!linkError && linked === false) await admin.auth.admin.deleteUser(data.user.id);
  if (linkError || !linked) throw failure;
  return login;
}

Deno.serve(async (req) => {
  let headers: Record<string, string> = {};
  try {
    headers = cors(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    const body = await readJsonLimited(req).catch(() => { throw new HttpError(400, 'Envio inválido.'); });
    if (body.action === 'signup') {
      const login = await register(body.invitation, body.password);
      return json({ ok: true, login }, 200, headers);
    }
    const token = req.headers.get('authorization')?.replace(/^Bearer /i, '');
    if (!token) throw new HttpError(401, 'Autenticação necessária.');
    const user = userClient(req);
    const { data: identity, error: authError } = await user.auth.getUser(token);
    if (authError || !identity.user) throw new HttpError(401, 'Sua sessão expirou.');
    const { data: claims, error: claimsError } = await user.auth.getClaims(token);
    if (claimsError || claims?.claims?.aal !== 'aal2') throw new HttpError(403, 'Confirme o segundo fator.');
    const admin = serviceClient();
    const forbidden = new HttpError(403, 'Acesso indisponível. Confirme o vínculo com a equipe.');
    if (body.action === 'view') {
      // RLS on patient_photos authorizes the authenticated caller, never accept a storage path from the client.
      if (!validInvitation(body.photoId)) throw new HttpError(400, 'Foto inválida.');
      const { data, error } = await user.from('patient_photos').select('object_path').eq('id', body.photoId).maybeSingle();
      if (error || !data) throw forbidden;
      const result = await admin.storage.from('fotos-lesoes').download(data.object_path);
      if (result.error || !result.data || !['image/jpeg','image/png','image/webp'].includes(result.data.type))
        throw new HttpError(404, 'Imagem indisponível.');
      // The Supabase SDK handles octet-stream as a Blob.
      return new Response(result.data, { headers: { ...headers, 'Content-Type': 'application/octet-stream',
        'X-Photo-Type': result.data.type, 'Access-Control-Expose-Headers': 'X-Photo-Type' } });
    }
    if (body.action !== 'upload' || !validPatientId(body.id) || !validCaptureDate(body.date))
      throw new HttpError(400, 'Confira a data e o cadastro.');
    const [{data: staff,error: roleError},{data: portal,error: linkError}] = await Promise.all([
      user.rpc('admin_access'),user.rpc('my_portal'),
    ]);
    if (roleError || linkError || (staff !== true && portal?.patient_id !== String(body.id))) throw forbidden;
    let bytes: Uint8Array;
    try { bytes = decodePhoto(body.photo); } catch { throw new HttpError(422, 'A imagem é inválida ou muito grande.'); }
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    const hash = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
    const path = 'followup/' + crypto.randomUUID() + '.jpg';
    const check = async (commit: boolean) => {
      const { data, error } = await admin.rpc('portal_upload', {
        p_patient_id: String(body.id), p_user: identity.user.id, p_path: path, p_hash: hash,
        p_date: body.date, p_commit: commit,
      });
      if (error) throw new HttpError(503, 'Não foi possível confirmar o envio. Atualize o histórico.');
      if (data === 'duplicate') throw new HttpError(409, 'Esta foto já consta no histórico.');
      if (data === 'limit') throw new HttpError(429, 'Limite temporário de fotos atingido. Tente mais tarde.');
      if (data !== 'allowed') throw forbidden;
    };
    await check(false);
    const { error } = await admin.storage.from('fotos-lesoes').upload(path, bytes, {
      contentType: 'image/jpeg', upsert: false, cacheControl: '0',
    });
    if (error) throw new HttpError(503, 'Não foi possível enviar a imagem.');
    await check(true);
    return json({ ok: true }, 200, headers);
  } catch (error) {
    return json({ ok: false, message: error instanceof HttpError ? error.message : 'Não foi possível confirmar a operação.' },
      error instanceof HttpError ? error.status : 503, headers);
  }
});
