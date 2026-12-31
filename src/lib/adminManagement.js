import { normalizeAdminEmail } from '../../supabase/functions/admin-invite/email.js';

const denied = { kind: 'denied', message: 'A gestão exige acesso de superadministrador e segundo fator. Entre novamente.' };
const unknown = { kind: 'error', message: 'Não foi possível confirmar a alteração. Confira a lista e o histórico antes de repetir.' };
const successes = {
  add: ['added', 'Acesso administrativo concedido. O segundo fator será exigido na entrada.'],
  suspend: ['suspended', 'Acesso administrativo suspenso.'],
  reactivate: ['reactivated', 'Acesso administrativo reativado.'],
  remove: ['removed', 'Permissão administrativa removida. A conta e o histórico foram preservados.'],
};
const refusals = {
  ineligible: 'Conta indisponível. Confira a confirmação do e-mail e se a conta está vinculada a um paciente ou à pesquisa.',
  protected: 'A conta do superadministrador está protegida.',
  stale: 'A lista mudou. Confira a situação atual antes de confirmar a ação novamente.',
  already_admin: 'Esta conta já faz parte da equipe. Confira se o acesso está suspenso.',
};

export async function loadDirectory(client, before) {
  try {
    const { data, error } = await client.rpc('admin_directory', { p_before: before });
    if (error?.code === '42501') return denied;
    if (!error && Array.isArray(data?.members) && Array.isArray(data.events)) {
      return { kind: 'ready', members: data.members, events: data.events, next: data.next_before ?? null };
    }
  } catch { /* Do not display provider errors or cached account data. */ }
  return { kind: 'error', message: 'Não foi possível consultar as permissões. Verifique a conexão e tente novamente.' };
}

async function sendInvite(client, email) {
  const { data, error } = await client.functions.invoke('admin-invite', { body: { email } });
  if (!error && data?.ok === true) return {
    kind: 'success', message: 'Convite enviado. O código vale por 10 minutos. Se necessário, repita o convite após 60 segundos. Quando a pessoa confirmar o e-mail, adicione o endereço novamente para liberar o acesso.',
  };
  const status = error?.context?.status ?? error?.status;
  if (status === 401 || status === 403) return denied;
  if (status === 409) return { kind: 'error', message: 'Confira se a conta já existe. Aguarde 60 segundos entre convites para o mesmo endereço. O limite total é de 10 por hora.' };
  if (status === 502) return { kind: 'error', message: 'Falha no envio. Verifique a configuração SMTP e o limite de mensagens do provedor.' };
  return unknown;
}

export async function changeAccess(client, { action, email, revision = null }) {
  // Revocation must work even if an existing member has since switched to
  // an address that is not eligible for a new invitation. Send the exact
  // address and revision from the server's directory for existing members.
  const target = action === 'add' || action === 'invite' ? normalizeAdminEmail(email) : email;
  if (!target) return { kind: 'error', message: 'Informe um e-mail válido da equipe.' };
  try {
    if (action === 'invite') return await sendInvite(client, target);
    if (!Object.hasOwn(successes, action) || (action !== 'add' && !revision)) return unknown;
    const { data, error } = await client.rpc('admin_manage', {
      p_action: action, p_email: target, p_revision: action === 'add' ? null : revision,
    });
    if (error) return error.code === '42501' ? denied : unknown;
    if (data === successes[action][0]) return { kind: 'success', message: successes[action][1] };
    if (action === 'add' && (data === 'not_found' || data === 'invite_pending')) {
      return { kind: 'offer', message: data === 'not_found' ? 'Este e-mail ainda não tem conta.' : 'Este e-mail tem um convite pendente.' };
    }
    if (Object.hasOwn(refusals, data)) return { kind: 'error', message: refusals[data] };
  } catch { /* A network failure can occur after the server commits a change. */ }
  return unknown;
}
