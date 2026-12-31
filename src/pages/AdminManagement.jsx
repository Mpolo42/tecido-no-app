import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, History, LockKeyhole, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { changeAccess, loadDirectory } from '../lib/adminManagement';
import { normalizeAdminEmail } from '../../supabase/functions/admin-invite/email.js';

const actions = {
  add: ['Adicionar administrador', 'A pessoa poderá consultar, editar e excluir registros de pacientes, ver fotos e acessar a Central de Treinamento da IA.'],
  suspend: ['Suspender', 'Novas consultas administrativas serão bloqueadas, inclusive nas sessões abertas. Você poderá reativar o acesso.'],
  reactivate: ['Reativar', 'A pessoa voltará a ter as permissões de administrador, incluindo acesso aos pacientes e às fotos.'],
  remove: ['Remover', 'A pessoa perderá a permissão de administrador. A conta, os registros realizados e o histórico serão preservados.'],
  invite: ['Enviar convite', 'A pessoa terá 10 minutos para digitar o código em “Tenho um convite”. Um novo envio substitui o código anterior. Depois da confirmação do e-mail, adicione o endereço novamente para conceder a permissão.'],
};
const eventNames = {
  add: 'Administrador adicionado', suspend: 'Acesso suspenso', reactivate: 'Acesso reativado',
  remove: 'Permissão removida', bootstrap: 'Superadministrador definido',
  invite_requested: 'Convite solicitado', invite_sent: 'Convite enviado', invite_failed: 'Falha no envio do convite',
};
const button = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-xl font-semibold text-sm disabled:opacity-50';
const primary = button + ' bg-indigo-700 hover:bg-indigo-800 text-white';
const outline = button + ' border border-slate-300 hover:bg-slate-100 text-slate-800';
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function Confirmation({ request, busy, onCancel, onConfirm }) {
  const dialog = useRef(null);
  const [label, description] = actions[request.action];
  const destructive = request.action === 'remove' || request.action === 'suspend';
  useEffect(() => {
    const current = dialog.current;
    current.showModal();
    return () => current.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="action-title" aria-describedby="action-target action-effect"
    aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
    className="m-auto rounded-2xl w-[calc(100%-2rem)] max-w-md p-6 backdrop:bg-slate-900/60 text-slate-800">
    <h2 id="action-title" className="text-xl font-bold text-slate-950">{label}?</h2>
    <p id="action-target" className="my-3 font-semibold break-all">{request.email}</p>
    <p id="action-effect" className="text-slate-700">{request.reason} {description}</p>
    <div className="flex justify-end gap-3 flex-wrap mt-6">
      <button type="button" autoFocus disabled={busy} className={outline} onClick={onCancel}>Cancelar</button>
      <button type="button" disabled={busy} className={destructive ? button + ' bg-rose-700 hover:bg-rose-800 text-white' : primary} onClick={onConfirm}>
        {busy ? 'Aguarde…' : label}
      </button>
    </div>
  </dialog>;
}

function Member({ member, busy, onRequest }) {
  const { superadmin, suspended, email, last_sign_in_at, mfa, revision } = member;
  const toggle = suspended ? 'reactivate' : 'suspend';
  return <li className="grid items-center gap-3 sm:gap-5 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_12rem_15rem]">
    <div className="min-w-0">
      <p className="break-all font-semibold text-slate-950">{email}</p>
      <p className="flex flex-wrap items-center gap-2 mt-1 text-sm">
        {superadmin ? 'Superadministrador' : 'Administrador'}
        <span className={suspended ? 'font-semibold text-amber-800' : 'font-semibold text-emerald-800'}>· {suspended ? 'Suspenso' : 'Ativo'}</span>
      </p>
    </div>
    <div className="text-sm text-slate-600">
      <p className={mfa ? 'text-emerald-800' : 'text-amber-800'}>Segundo fator {mfa ? 'ativo' : 'pendente'}</p>
      <p className="mt-1">Último acesso <span className="md:block tabular-nums">{last_sign_in_at ? date.format(new Date(last_sign_in_at)) : 'ainda sem login'}</span></p>
    </div>
    {superadmin ?
      <p className="inline-flex items-center md:justify-end gap-2 text-sm text-indigo-800 font-semibold"><LockKeyhole size={16} aria-hidden="true" />Conta protegida</p>
      : <div className="flex flex-wrap md:justify-end gap-2">
        <button type="button" className={outline} disabled={busy} onClick={() => onRequest({ action: toggle, email, revision })}>
          {actions[toggle][0]}<span className="sr-only"> {email}</span>
        </button>
        <button type="button" className={button + ' text-rose-800 hover:bg-rose-50'} disabled={busy} onClick={() => onRequest({ action: 'remove', email, revision })}>
          Remover<span className="sr-only"> {email}</span>
        </button>
      </div>}
  </li>;
}

function EventLog({ events, next, onMore, busy }) {
  const firstNewEvent = useRef(null);
  const list = useRef(null);
  useEffect(() => {
    const index = firstNewEvent.current;
    if (index !== null && events.length > index) list.current?.children[index]?.focus();
    firstNewEvent.current = null;
  }, [events]);
  return <section aria-labelledby="event-title" className="mt-10">
    <h2 id="event-title" className="text-xl font-bold flex gap-2 items-center text-slate-900"><History aria-hidden="true" size={21} />Histórico de alterações</h2>
    <p aria-live="polite" className="mt-1 mb-4 text-sm text-slate-600">
      {events.length ? `${events.length} ${events.length === 1 ? 'registro exibido' : 'registros exibidos'} · Mais recentes primeiro · Horário local` : 'Nenhuma alteração registrada.'}
    </p>
    <ol ref={list} aria-busy={busy} className="divide-y divide-slate-200 border-y border-slate-200">
      {events.map(event => <li key={event.id} tabIndex={-1} className="py-4 grid gap-1 md:gap-5 md:grid-cols-[11rem_1fr_1fr] text-sm">
        <time dateTime={event.occurred_at} className="text-slate-600 tabular-nums">{date.format(new Date(event.occurred_at))}</time>
        <div className="min-w-0"><p className="font-semibold">{eventNames[event.action] || 'Acesso alterado'}</p><p className="break-all">{event.target_email}</p></div>
        <p className="text-slate-600 min-w-0">Por <span className="break-all">{event.actor_email || 'sistema'}</span></p>
      </li>)}
    </ol>
    <div className="flex gap-3 mt-4 items-center flex-wrap">
      {next != null && <button type="button" disabled={busy} onClick={() => { firstNewEvent.current = events.length; onMore(); }} className={outline}>{busy ? 'Consultando…' : 'Carregar alterações anteriores'}</button>}
      {events.length >= 20 && <button type="button" className={button + ' text-indigo-800 hover:bg-indigo-50'} onClick={() => document.getElementById('access-title')?.focus()}>Voltar ao topo</button>}
    </div>
  </section>;
}

export default function AdminManagement({ onBack }) {
  const [directory, setDirectory] = useState(null);
  const [email, setEmail] = useState('');
  const [request, setRequest] = useState(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState(null);
  const message = useRef(null);

  useEffect(() => {
    let active = true;
    loadDirectory(supabase, null).then(result => {
      if (active) { setDirectory(result); setBusy(false); }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (notice) message.current?.focus();
  }, [notice]);

  async function reload(append = false, result = null) {
    setBusy(true);
    const page = await loadDirectory(supabase, append ? directory.next : null);
    if (append && page.kind === 'ready') page.events = [...directory.events, ...page.events];
    setDirectory(page);
    setNotice(result);
    setBusy(false);
  }

  function add(event) {
    event.preventDefault();
    const target = normalizeAdminEmail(email);
    if (!target) {
      setNotice({ kind: 'error', message: 'Informe um e-mail válido da equipe.' });
      return;
    }
    setRequest({ action: 'add', email: target });
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    const result = await changeAccess(supabase, request);
    if (result.kind === 'offer') {
      setRequest({ action: 'invite', email: request.email, reason: result.message });
      setBusy(false);
      return;
    }
    setRequest(null);
    if (result.kind === 'denied') {
      setDirectory(result);
      setNotice(null);
      setBusy(false);
      return;
    }
    if (result.kind === 'success' && ['add', 'invite'].includes(request.action)) setEmail('');
    await reload(false, result);
  }

  return <section aria-labelledby="access-title" className="max-w-5xl mx-auto px-4 sm:px-6 pb-12 pt-5 text-slate-800">
    <div className="mb-4 flex justify-between gap-2 flex-wrap">
      <button type="button" disabled={!!request} className={button + ' text-indigo-800 hover:bg-indigo-50 -ml-3'} onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />Voltar ao painel</button>
      <button type="button" className={outline} onClick={() => reload()} disabled={busy}><RefreshCw size={16} aria-hidden="true" />Atualizar</button>
    </div>
    <h1 id="access-title" tabIndex={-1} className="text-2xl sm:text-3xl font-extrabold text-slate-950">Gestão de Administradores</h1>
    {notice && <p ref={message} tabIndex={-1} role={notice.kind === 'success' ? 'status' : 'alert'}
      className={'mt-5 p-4 rounded-xl ' + (notice.kind === 'success' ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900')}>{notice.message}</p>}
    {!directory && <p role="status" className="py-8">Consultando permissões…</p>}
    {directory?.message && <p role="alert" className="mt-5 p-4 bg-rose-50 text-rose-900 rounded-xl">{directory.message}</p>}
    {directory?.kind === 'ready' && <>
      <form onSubmit={add} className="my-6 p-4 sm:p-5 rounded-2xl bg-indigo-50 border border-indigo-100">
        <label htmlFor="admin-email" className="font-semibold text-slate-900">E-mail do novo administrador</label>
        <div className="flex flex-col sm:flex-row gap-3 mt-2">
          <input id="admin-email" type="email" required maxLength={254} value={email} disabled={busy}
            onChange={event => setEmail(event.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="none" aria-describedby="admin-email-help"
            className="bg-white border border-slate-400 min-w-0 flex-1 px-4 py-3 rounded-xl" placeholder="nome@exemplo.com" />
          <button className={primary} type="submit" disabled={busy}><UserPlus size={18} aria-hidden="true" />Adicionar administrador</button>
        </div>
        <p className="mt-2 text-sm text-indigo-950" id="admin-email-help">Use o e-mail confirmado de um membro da equipe. Se a pessoa ainda não tiver conta, você poderá enviar um convite.</p>
      </form>
      <h2 className="text-xl font-bold mb-3 flex gap-2 items-center text-slate-900"><ShieldCheck size={21} aria-hidden="true" />Equipe administrativa</h2>
      <ul aria-busy={busy} className="rounded-2xl divide-y divide-slate-200 border border-slate-200 bg-white">
        {directory.members.map(member => <Member key={member.user_id} member={member} busy={busy} onRequest={setRequest} />)}
      </ul>
      <EventLog events={directory.events} next={directory.next} busy={busy} onMore={() => reload(true)} />
      {request && <Confirmation key={request.action} request={request} busy={busy} onConfirm={confirm} onCancel={() => setRequest(null)} />}
    </>}
  </section>;
}
