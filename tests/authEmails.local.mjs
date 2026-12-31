// Disposable CLI Auth + Mailpit only. Never log credentials, codes or email bodies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:54321/auth/v1';
const box = 'http://127.0.0.1:54324/api/v1';
const cli = args => execFileSync('supabase', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000,
});
const local = cli(['status', '-o', 'env']);
const key = name => local.match(new RegExp('^' + name + '="?([^"\\r\\n]+)"?', 'm'))?.[1];
const service = key('SERVICE_ROLE_KEY');
const anon = key('ANON_KEY');
assert.ok(service && anon && key('API_URL') === 'http://127.0.0.1:54321', 'Local CLI configuration required');
const email = 'equipe-' + randomUUID() + '@example.org';
const password = 'Aa!7' + randomUUID().slice(0, 8);
const replacement = 'Ba!8' + randomUUID().slice(0, 8);

async function auth(path, body, { session = anon, method = 'POST', reject } = {}) {
  const response = await fetch(base + path, {
    method, redirect: 'error', headers: {
      apikey: session === service ? service : anon,
      authorization: 'Bearer ' + session, 'content-type': 'application/json',
    },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || reject) {
    const code = /^[a-z_]{1,64}$/.test(result.error_code ?? '') ? result.error_code : 'unknown';
    assert.ok(reject && !response.ok && code === reject && !result.access_token && !result.refresh_token,
      path.split('?')[0] + ' HTTP ' + response.status + ' ' + code + ', expected ' + (reject || 'success'));
    return;
  }
  return result;
}

async function mailpit(path) {
  const response = await fetch(box + path, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.ok(response.ok, 'Mailpit HTTP ' + response.status);
  return response.json();
}

const seen = new Set();
async function received(kind, recipient = email) {
  const template = readFileSync(new URL('../supabase/templates/' + kind + '.html', import.meta.url), 'utf8');
  const subject = template.match(/<title>([^<]+)<\/title>/)[1];
  for (let i = 0; i < 25; i++) {
    const { messages } = await mailpit('/messages');
    const hit = messages.find(m => !seen.has(m.ID) && m.To.some(t => t.Address === recipient) && m.Subject === subject);
    if (!hit) { await delay(400); continue; }
    seen.add(hit.ID);
    const mail = await mailpit('/message/' + encodeURIComponent(hit.ID));
    assert.ok(mail.HTML.includes('Tecido-NO') && mail.HTML.includes('#4f46e5'), kind + ' branding');
    assert.ok(!/<(?:a|img|form|script)\b|(?:href|src)\s*=|https?:|{{/i.test(mail.HTML), kind + ' link-free email');
    // Ignore numeric CSS colors. Treat a leading zero as part of the code.
    const visible = mail.HTML.replace(/<style\b[^>]*>[\s\S]*?<\/style>|<[^>]+>/gi, ' ');
    const codes = visible.match(/\b[0-9]{6}\b/g) || [];
    assert.equal(codes.length, kind === 'password_changed' ? 0 : 1, kind + ' six-digit code count');
    if (codes.length) assert.ok(visible.includes('10 minutos'), kind + ' expiry notice');
    console.log('Mailpit received the branded ' + kind + ' template without links');
    return codes[0];
  }
  assert.fail('No matching ' + kind + ' message in Mailpit');
}

async function verify(type, token) {
  const reject = 'otp_expired';
  const wrong = ((Number(token[0]) + 1) % 10) + token.slice(1);
  await auth('/verify', { type, email, token: wrong }, { reject });
  await auth('/verify', { type: type === 'invite' ? 'recovery' : 'invite', email, token }, { reject });
  const result = await auth('/verify', { type, email, token });
  assert.ok(result.access_token && result.refresh_token && result.user?.id &&
    result.user.email === email && result.user.email_confirmed_at, type + ' session');
  if (type === 'invite') assert.ok(result.user.invited_at, 'Invitation marker required');
  await auth('/verify', { type, email, token }, { reject });
  console.log(type + ' accepted once, wrong code, wrong purpose and replay rejected');
  return result;
}

// Standard RFC 6238 authenticator for the synthetic user's disposable TOTP factor.
function authenticatorCode(secret) {
  assert.ok(/^[A-Z2-7]+=*$/.test(secret ?? ''), 'Invalid local TOTP enrollment');
  const bits = Array.from(secret.replace(/=+$/, ''), c =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map(chunk => parseInt(chunk, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', key).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

async function challenge(session, factor) {
  const path = '/factors/' + factor.id;
  const { id } = await auth(path + '/challenge', {}, { session });
  const result = await auth(path + '/verify', {
    challenge_id: id, code: authenticatorCode(factor.totp.secret),
  }, { session });
  assert.ok(result.access_token, 'MFA session required');
  return result.access_token;
}

await auth('/signup', { email: 'blocked-' + randomUUID() + '@example.org', password }, { reject: 'signup_disabled' });
console.log('Public signup rejected by Auth');
await auth('/invite', { email }, { session: service });
const invited = await verify('invite', await received('invite'));
await auth('/user', { password }, { session: invited.access_token, method: 'PUT' });
await received('password_changed');
const factor = await auth('/factors', { factor_type: 'totp' }, { session: invited.access_token });
await challenge(invited.access_token, factor);

await auth('/recover', { email });
const expired = await received('recovery');
await auth('/recover', { email }, { reject: 'over_email_send_rate_limit' });
// Age just this fixture in the disposable local DB rather than waiting ten minutes.
cli(['db', 'query', '--local', "update auth.users set recovery_sent_at = now() - interval '601 seconds' where email = '" + email + "'"]);
await auth('/verify', { type: 'recovery', email, token: expired }, { reject: 'otp_expired' });
console.log('Immediate resend and expired code rejected by Auth');
await auth('/recover', { email });
const recovered = await verify('recovery', await received('recovery'));
assert.ok(recovered.user.id === invited.user.id, 'Recovery changed identity');
await auth('/user', { password: replacement }, {
  method: 'PUT', session: recovered.access_token, reject: 'insufficient_aal',
});
const verified = await challenge(recovered.access_token, factor);
await auth('/user', { password: replacement }, { method: 'PUT', session: verified });
await received('password_changed');
await auth('/token?grant_type=password', { email, password }, { reject: 'invalid_credentials' });
const login = await auth('/token?grant_type=password', { email, password: replacement });
assert.ok(login.user?.id === invited.user.id && login.access_token, 'New password login');
console.log('MFA required after recovery. Old password rejected and new password accepted. No external email sent.');

// Reset only the local fixture's resend timestamp before the browser requests its own code.
cli(['db', 'query', '--local', "update auth.users set recovery_sent_at = now() - interval '61 seconds' where email = '" + email + "'"]);
const { testOtpBrowser } = await import('./otpBrowser.local.mjs');
await testOtpBrowser({ anon, auth, service, received, authenticatorCode, email, factor });
