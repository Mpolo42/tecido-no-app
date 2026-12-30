import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAdminInvite } from '../supabase/functions/admin-invite/handler.ts';
import { normalizeAdminEmail } from '../supabase/functions/admin-invite/email.js';

const attempt = '9a6ed453-a45d-496b-aa57-9704caaccb1b';
const address = 'staff+rota@example.org';

// Exercise the Edge Function's request handler with no network or SMTP calls.
function fixture({
  token = 'Bearer synthetic', method = 'POST', body = { email: ' Staff+Rota@Example.Org ' },
  identity = { user: { id: 'owner' } }, claims = { sub: 'owner', aal: 'aal2' },
  start = { data: attempt }, finish = { data: true }, delivery = { data: { user: { id: 'invited' } } },
} = {}) {
  const calls = [];
  const request = new Request('https://example.test/admin-invite', {
    method, headers: { 'content-type': 'application/json', authorization: token },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
  const userClient = () => ({
    auth: {
      async getUser(token) { calls.push(['getUser', token]); return { data: identity }; },
      async getClaims(token) { calls.push(['getClaims', token]); return { data: { claims } }; },
    },
    async rpc(name, args) { calls.push(['user', name, args]); return start; },
  });
  const serviceClient = () => {
    calls.push(['serviceClient']);
    return {
      auth: { admin: {
        async inviteUserByEmail(email, options) {
          calls.push(['inviteUserByEmail', email, options]);
          if (delivery instanceof Error) throw delivery;
          return delivery;
        },
      } },
      async rpc(name, args) { calls.push(['service', name, args]); return finish; },
    };
  };
  return { calls, run: () => handleAdminInvite(request, userClient, serviceClient) };
}

test('normalizes staff email and rejects internal aliases and invalid recipients', () => {
  assert.equal(normalizeAdminEmail(' Staff+Rota@EXAMPLE.org '), address);
  for (const value of [null, false, {}, ['a@example.org'], '', 'user', 'a@b', 'staff@a..com',
    'token@acesso.tecidono.INVALID', 'x@example.org\r\nBcc: b@example.org', 'x@-invalid.com',
    'a..b@example.org', 'a.@example.org', '.b@example.org', 'a@b.c@d.org',
    'x'.repeat(65) + '@example.org', 'x@' + 'x'.repeat(64) + '.org']) {
    assert.equal(normalizeAdminEmail(value), '');
  }
});

test('a verified caller can invite only after the owner RPC authorizes a specific attempt', async () => {
  const f = fixture();
  assert.equal(await f.run(), 200);
  assert.deepEqual(f.calls, [
    ['getUser', 'synthetic'], ['getClaims', 'synthetic'],
    ['user', 'admin_invite_start', { p_email: address }], ['serviceClient'],
    ['inviteUserByEmail', address, { redirectTo: 'https://tecido-no-app-inky.vercel.app/redefinir-senha' }],
    ['service', 'admin_invite_finish', { p_attempt: attempt, p_success: true }],
  ]);
});

test('blocks redirects, role parameters, invalid, oversized and unauthenticated requests', async () => {
  for (const [options, expected] of [
    [{ method: 'GET' }, 405], [{ token: '' }, 401], [{ token: 'Basic fake' }, 401],
    [{ body: null }, 400], [{ body: { email: 'x'.repeat(1100) } }, 400],
    [{ body: { email: address, redirectTo: 'https://example.test' } }, 400],
    [{ body: { email: address, superadmin: true } }, 400], [{ body: { email: 'x@x.invalid' } }, 400],
  ]) {
    const f = fixture(options);
    assert.equal(await f.run(), expected);
    assert.deepEqual(f.calls, []);
  }
});

test('identity, assurance, authorization, eligibility and quota failures never use the service key', async () => {
  for (const [options, expected] of [
    [{ identity: { user: null } }, 401],
    [{ claims: { sub: 'owner', aal: 'aal1' } }, 403],
    [{ claims: { sub: 'other', aal: 'aal2' } }, 403],
    [{ start: { error: { code: '42501' } } }, 403],
    [{ start: { data: null } }, 409],
    [{ start: { data: true } }, 503],
    [{ start: { error: { code: 'XX000' } } }, 503],
  ]) {
    const f = fixture(options);
    assert.equal(await f.run(), expected);
    assert.equal(f.calls.some(([name]) => name === 'serviceClient'), false);
  }
});

test('provider rejection, missing user and transport failure all record failure without disclosing details', async () => {
  for (const delivery of [{ error: { message: 'SMTP provider details' } }, { data: {} }, new Error('network')]) {
    const f = fixture({ delivery });
    assert.equal(await f.run(), 502);
    assert.deepEqual(f.calls.at(-1), ['service', 'admin_invite_finish', { p_attempt: attempt, p_success: false }]);
  }
});

test('an unconfirmed audit never reports success or resends the invitation', async () => {
  for (const finish of [{ data: false }, { error: { code: '42501' } }]) {
    const f = fixture({ finish });
    assert.equal(await f.run(), 503);
    assert.equal(f.calls.filter(([name]) => name === 'inviteUserByEmail').length, 1);
  }
});
