import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeAccess, loadDirectory } from '../src/lib/adminManagement.js';

const email = 'equipe@example.org';
const revision = 'be9ed8e3-6d9b-4dad-941b-f94f7c426d8d';

test('directory requests use the audit cursor and preserve the returned member and event data', async () => {
  const members = [{ email, revision, suspended: true, superadmin: false }];
  const events = Array.from({ length: 20 }, (_, index) => ({ id: 42 - index, action: 'suspend', target_email: email }));
  const calls = [];
  const client = { rpc: (...args) => {
    calls.push(args);
    return args[1].p_before === 23
      ? { data: { members, events: [{ id: 22, action: 'add', target_email: email }], next_before: null } }
      : { data: { members, events, next_before: 23 } };
  } };
  const first = await loadDirectory(client, null);
  assert.deepEqual(first, { kind: 'ready', members, events, next: 23 });
  const last = await loadDirectory(client, first.next);
  assert.equal(last.next, null);
  assert.equal(last.events[0].id, 22);
  assert.deepEqual(calls, [['admin_directory', { p_before: null }], ['admin_directory', { p_before: 23 }]]);
});

test('access denial or malformed replies never leave the member list available', async () => {
  const data = { members: [{ email }], events: [] };
  const result = await loadDirectory({ rpc: () => ({ data, error: { code: '42501' } }) }, null);
  assert.equal(result.kind, 'denied');
  assert.equal(result.members, undefined);
  for (const rpc of [() => ({ data: { members: [] } }), () => { throw Error(email); }]) {
    const failure = await loadDirectory({ rpc }, null);
    assert.equal(failure.kind, 'error');
    assert.ok(!failure.message.includes(email));
  }
});

test('canonical e-mail for grants and exact directory identity for changes, without caller-controlled flags', async () => {
  for (const [action, status] of [['add', 'added'], ['suspend', 'suspended'], ['reactivate', 'reactivated'], ['remove', 'removed']]) {
    const calls = [];
    const client = { rpc: (...args) => { calls.push(args); return { data: status }; } };
    const input = action === 'add' ? '  EQUIPE@example.org ' : 'Legado@example.invalid';
    const result = await changeAccess(client, { action, email: input, revision, superadmin: true });
    assert.equal(result.kind, 'success');
    assert.deepEqual(calls, [['admin_manage', { p_action: action, p_email: action === 'add' ? email : input, p_revision: action === 'add' ? null : revision }]]);
  }
});

test('invalid targets, missing revisions and unsupported actions never contact the server', async () => {
  let calls = 0;
  const rpc = () => { calls++; };
  for (const input of [
    { action: 'add', email: 'bad' }, { action: 'invite', email: 'login@acesso.tecidono.invalid' },
    { action: 'promote', email, revision }, { action: 'constructor', email, revision },
    { action: 'remove', email }, { action: 'suspend', email }, { action: 'reactivate', email },
  ]) {
    const outcome = await changeAccess({ rpc, functions: { invoke: rpc } }, input);
    assert.equal(outcome.kind, 'error');
  }
  assert.equal(calls, 0);
});

test('only a missing account or pending invitation produces an explicit invite offer, never an automatic send', async () => {
  let calls = 0;
  for (const data of ['not_found', 'invite_pending', 'protected', 'stale', 'already_admin', 'ineligible', 'removed', null]) {
    const client = { rpc: () => ({ data }), functions: { invoke: () => { calls++; } } };
    const result = await changeAccess(client, { action: 'add', email });
    assert.equal(result.kind, ['not_found', 'invite_pending'].includes(data) ? 'offer' : 'error');
  }
  assert.equal(calls, 0);
});

test('invitation uses the Edge Function and explains that a new grant is still required', async () => {
  const calls = [];
  const invoke = (...args) => { calls.push(args); return { data: { ok: true } }; };
  const result = await changeAccess({ functions: { invoke } }, { action: 'invite', email });
  assert.equal(result.kind, 'success');
  assert.match(result.message, /adicione o endereço novamente/);
  assert.deepEqual(calls, [['admin-invite', { body: { email } }]]);
});

test('access denial, provider failures and network errors are not presented as successful changes', async () => {
  for (const status of [401, 403, 409, 502, 503]) {
    const invoke = () => ({ data: { ok: true }, error: { context: { status }, message: email } });
    const outcome = await changeAccess({ functions: { invoke } }, { action: 'invite', email });
    assert.equal(outcome.kind, [401, 403].includes(status) ? 'denied' : 'error');
    assert.ok(!outcome.message.includes(email));
    if (status === 502) assert.match(outcome.message, /SMTP/);
  }
  const forbidden = await changeAccess({ rpc: () => ({ error: { code: '42501' } }) }, { action: 'remove', email, revision });
  assert.equal(forbidden.kind, 'denied');
  const offline = await changeAccess({ rpc: () => { throw Error(email); } }, { action: 'add', email });
  assert.equal(offline.kind, 'error');
  assert.ok(!offline.message.includes(email));
});
