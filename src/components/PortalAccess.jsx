import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { showCode, portalRequest } from '../lib/portal';
import { validInvitation, validPortalPassword } from '../../supabase/functions/_shared/portal';
import { newPasswordError, PASSWORD_HINT } from '../lib/password';

const actionClass = 'rounded-xl px-4 py-3 bg-indigo-700 text-white font-semibold disabled:opacity-50';
const fieldClass = 'block w-full mt-1 rounded-xl border-2 border-slate-300 px-3 py-3 focus:border-indigo-600';

export function CreateAccess({ onBack }) {
  const [login, setLogin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function create(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const invitation = data.get('invitation').trim();
    const password = data.get('password');
    if (!validInvitation(invitation)) return setError('Cole o convite completo recebido da equipe.');
    const issue = newPasswordError(password, data.get('repeat'));
    if (issue || !validPortalPassword(password)) return setError(issue || PASSWORD_HINT);
    setError('');
    setBusy(true);
    try {
      const result = await portalRequest({ action: 'signup', invitation, password });
      form.reset();
      setLogin(result.login);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <>
    <h1 id="login-title" className="text-2xl font-extrabold text-center">{login ? 'Conta criada' : 'Criar conta de paciente'}</h1>
    {login ? <div role="status" className="space-y-3 mt-5">
      <p>Guarde seu identificador para entrar no site.</p>
      <code className="block break-all bg-indigo-50 p-3 rounded-xl text-lg font-bold select-all">{showCode(login)}</code>
      <p>Confirme este identificador com a equipe em até 7 dias para liberar o vínculo. Nunca compartilhe a senha nem códigos do autenticador.</p>
    </div> : <form onSubmit={create} className="space-y-4 mt-4">
      <p>Use o convite recebido da equipe após o <Link className="text-indigo-700 underline" to="/cadastro">cadastro para acompanhamento</Link>. A equipe ainda precisará aprovar o acesso.</p>
      <label className="block font-semibold">Convite de uso único<input required name="invitation" maxLength={50} autoComplete="off" spellCheck={false} className={fieldClass} /></label>
      <label className="block font-semibold">Crie uma senha<input required name="password" type="password" autoComplete="new-password" aria-describedby="password-hint" className={fieldClass} /></label>
      <p id="password-hint" className="text-sm text-slate-600">{PASSWORD_HINT}</p>
      <label className="block font-semibold">Repita a senha<input required name="repeat" type="password" autoComplete="new-password" className={fieldClass} /></label>
      {error && <p role="alert" className="text-rose-800">{error}</p>}
      <button disabled={busy} className={actionClass}>{busy ? 'Criando conta…' : 'Criar minha conta'}</button>
    </form>}
    <button disabled={busy} onClick={() => onBack(login)} className="block mt-3 py-3 text-indigo-700 underline">{login ? 'Ir para o login' : 'Voltar para o login'}</button>
  </>;
}

async function manage(id, action, revision = null) {
  const { data, error } = await supabase.rpc('manage_portal', { p_patient_id: id, p_action: action, p_revision: revision });
  if (error || !data) throw new Error('Atualize a situação do vínculo antes de tentar novamente.');
  return data;
}

export function ManageAccess({ id }) {
  const [item, setItem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [reject, setReject] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    manage(id, 'status').then(data => { if (live) setItem(data); }).catch(err => { if (live) setError(err.message); });
    return () => { live = false; };
  }, [id]);
  async function update(action) {
    if (busy) return;
    setBusy(true); setError(''); setConfirm(false); setReject(false); setCopied(false);
    try { setItem(await manage(id, action, item?.revision)); }
    catch (err) { setItem(null); setError(err.message); }
    finally { setBusy(false); }
  }
  const status = item?.status;
  const titles = { none: 'Sem conta vinculada', invited: 'Convite gerado', processing: 'Convite utilizado', pending: 'Aguardando aprovação', approved: 'Acesso aprovado', expired: 'Prazo vencido' };
  return <section className="my-5 space-y-3 border rounded-2xl border-indigo-200 p-4 bg-indigo-50/50">
    <h3 className="font-bold text-lg">Acesso do paciente</h3>
    <p role="status">{titles[status] || (error ? 'Vínculo indisponível' : 'Consultando…')}</p>
    {item?.login && <p>Identificador <strong className="font-mono break-all">{showCode(item.login)}</strong></p>}
    {item?.expires && ['pending','invited'].includes(status) && <p className="text-sm">Prazo até {new Date(item.expires).toLocaleString('pt-BR')}.</p>}
    {item?.invitation && <>
      <p>Confirme a identidade e entregue o convite em canal privado. Ele aparece uma única vez. O paciente deve abrir “Entrar” e “Criar conta de paciente”.</p>
      <code className="block break-all p-3 bg-white rounded-xl select-all">{item.invitation}</code>
      <button type="button" className="underline text-indigo-800 min-h-11" onClick={async () => {
        try { await navigator.clipboard.writeText(item.invitation); setCopied(true); }
        catch { setError('Selecione e copie o convite manualmente.'); }
      }}>{copied ? 'Convite copiado' : 'Copiar convite'}</button>
    </>}
    {status === 'processing' && <p>Atualize a situação. Se a criação da conta falhou, revogue este convite e gere outro.</p>}
    {status && status !== 'none' && <label className="flex items-start gap-3">
      <input className="mt-1 w-5 h-5 shrink-0" type="checkbox" checked={confirm} onChange={e => { setConfirm(e.target.checked); setReject(false); }} />
      {status === 'pending' ? 'Confirmei com o paciente, pelo canal de atendimento já conhecido, a identidade e o identificador acima.' : 'Quero cancelar o convite ou revogar o acesso atual.'}
    </label>}
    {error && <p role="alert" className="text-rose-800">{error}</p>}
    {status === 'pending' && <label className="flex gap-3 items-start"><input type="checkbox" className="mt-1 w-5 h-5 shrink-0" checked={reject} onChange={e => { setReject(e.target.checked); setConfirm(false); }} />Recusar esta solicitação e invalidar o convite</label>}
    <div className="flex flex-wrap gap-3">
      {status === 'none' && <button disabled={busy} className={actionClass} onClick={() => update('issue')}>Gerar convite de 24 horas</button>}
      {status === 'pending' && <button disabled={busy || !confirm} className={actionClass} onClick={() => update('approve')}>Aprovar vínculo</button>}
      {status && status !== 'none' && <button disabled={busy || !(status === 'pending' ? reject : confirm)} onClick={() => update('revoke')} className="text-rose-800 font-semibold disabled:opacity-50 min-h-11">{status === 'pending' ? 'Recusar solicitação' : 'Revogar acesso'}</button>}
      <button disabled={busy} onClick={() => update('status')} className="text-indigo-800 underline min-h-11">Atualizar situação</button>
    </div>
  </section>;
}
