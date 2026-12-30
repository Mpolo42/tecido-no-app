// Only run against the disposable local Supabase CLI project and Mailpit.
// No external recipients, tokens, callback URLs or message bodies in test output.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:54321/auth/v1';
const box = 'http://127.0.0.1:54324/api/v1';
const redirect = 'http://127.0.0.1:4173/redefinir-senha';
const local = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] });
const key = name => local.match(new RegExp('^' + name + '="?([^"\\r\\n]+)"?', 'm'))?.[1];
const service = key('SERVICE_ROLE_KEY');
const anon = key('ANON_KEY');
assert.ok(service && anon && key('API_URL') === 'http://127.0.0.1:54321', 'Local CLI configuration required');
const email = 'equipe-' + randomUUID() + '@example.org';
const password = 'Aa!7' + randomUUID().slice(0,8);

async function auth(path, body, token=anon, method='POST') {
  const response = await fetch(base + path, {
    method, redirect: 'error', headers: { apikey: token === service ? service : anon,
      authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const code = (await response.json().catch(() => ({}))).error_code;
    const reason = /^[a-z_]{1,64}$/.test(code ?? '') ? code : 'unknown';
    assert.fail(path.split('?')[0] + ' HTTP ' + response.status + ' ' + reason);
  }
}
async function mailpit(path) {
  const response = await fetch(box + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.ok(response.ok, 'Mailpit HTTP ' + response.status);
  return response.json();
}
async function received(kind) {
  const template = readFileSync(new URL('../supabase/templates/' + kind + '.html', import.meta.url),'utf8');
  const subject = template.match(/<title>([^<]+)<\/title>/)[1];
  for (let i=0;i<25;i++) {
    const { messages } = await mailpit('/messages');
    const hit = messages.find(m => m.To.some(t => t.Address === email) && m.Subject === subject);
    if (!hit) { await delay(400); continue; }
    const mail = await mailpit('/message/' + encodeURIComponent(hit.ID));
    assert.ok(mail.HTML.includes('Tecido-NO') && mail.HTML.includes('#4f46e5'), kind + ' branding');
    const links = [...mail.HTML.matchAll(/href="([^"]+)"/g)];
    assert.equal(links.length, kind === 'password_changed' ? 0 : 1);
    console.log('Mailpit received the branded ' + kind + ' template');
    if (!links.length) return;
    const url = new URL(links[0][1].replaceAll('&amp;', '&'));
    assert.ok(url.origin + url.pathname === base + '/verify' && url.searchParams.get('type') === kind &&
      url.searchParams.get('token') && url.searchParams.get('redirect_to') === redirect, kind + ' confirmation URL');
    const confirmation = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    assert.ok([302,303].includes(confirmation.status), kind + ' confirmation response');
    const location = new URL(confirmation.headers.get('location'));
    const params = new URLSearchParams(location.hash.slice(1));
    assert.ok(location.origin + location.pathname === redirect && params.get('type') === kind &&
      params.get('access_token'), kind + ' password page');
    return params.get('access_token');
  }
  assert.fail('No matching ' + kind + ' message in Mailpit');
}
const query = '?redirect_to=' + encodeURIComponent(redirect);
const signup = await fetch(base + '/signup', {
  method: 'POST', redirect: 'error',
  headers: { apikey: anon, authorization: 'Bearer ' + anon, 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'blocked-' + randomUUID() + '@example.org', password }),
  signal: AbortSignal.timeout(10000),
});
assert.ok(!signup.ok && (await signup.json()).error_code === 'signup_disabled', 'Public signup must remain disabled');
console.log('Public signup rejected by Auth');
await auth('/invite' + query, { email }, service);
const session = await received('invite');
await auth('/user', { password }, session, 'PUT');
await auth('/recover' + query, { email });
const recovered = await received('recovery');
await auth('/user', { password: 'Ba!8' + randomUUID().slice(0,8) }, recovered, 'PUT');
await received('password_changed');
console.log('Invite and recovery verified on loopback. No external email sent.');
