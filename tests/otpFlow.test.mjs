import test from 'node:test';
import assert from 'node:assert/strict';
import { createOtpFlow } from '../src/lib/otpFlow.js';

const email = 'team@example.org';
const otp = '012345';
function fixture(t) {
  const memory = new Map();
  const calls = [];
  const user = { id: 'staff', email, email_confirmed_at: 'today', invited_at: 'yesterday' };
  const session = { user, access_token: 'temporary' };
  const auth = {
    resetPasswordForEmail: async (...args) => { calls.push(args); return {}; },
    verifyOtp: async args => { calls.push(args); return { data: { user, session } }; },
    getSession: async () => ({ data: { session } }),
    mfa: { getAuthenticatorAssuranceLevel: async token => {
      assert.equal(token, 'temporary');
      return { data: { nextLevel: 'aal2', currentLevel: 'aal1' } };
    } },
    signOut: async opts => calls.push(opts), dispose: async () => {},
  };
  let time = 1_000_000;
  const options = { storage: () => ({ getItem: k => memory.get(k), setItem: (k,v) => memory.set(k,v) }),
    createAuth: () => auth, now: () => time, origin: () => 'https://example.org' };
  function init() {
    const flow = createOtpFlow(options);
    t.after(() => flow.discard(flow.current()));
    return flow;
  }
  return { flow: init(), init, calls, memory, user, auth, options, advance: ms => { time += ms; } };
}

test('recovery cooldown survives reload and persists only anonymous timing information', async t => {
  const {flow, init, advance, calls, memory} = fixture(t);
  await flow.sendRecovery(' Team@Example.org ');
  const other = init();
  assert.equal(other.getResendSeconds(), 60);
  advance(59999);
  await assert.rejects(other.sendRecovery(email), /60 segundos/);
  assert.equal(calls.length, 1);
  advance(1);
  await other.sendRecovery(email);
  assert.deepEqual(calls[1], [email, {redirectTo:'https://example.org/redefinir-senha'}]);
  assert.doesNotMatch(JSON.stringify([...memory]), /@|012345|temporary/);
});

test('rejects aliases, wrong lengths and unrelated OTP purposes before sending', async t => {
  const { flow, calls } = fixture(t);
  await assert.rejects(flow.sendRecovery('alias@acesso.tecidono.invalid'));
  for (const value of ['12345', 123456, '1234567', '12 345', '12a456', '１２３４５６']) {
    await assert.rejects(flow.verifyEmailCode(email, value, 'recovery'));
  }
  await assert.rejects(flow.verifyEmailCode(email, otp, 'signup'));
  assert.equal(calls.length, 0);
});

test('unknown address and per-address throttle give the same neutral result', async t => {
  for (const code of ['user_not_found','over_email_send_rate_limit']) {
    const { flow, auth } = fixture(t);
    auth.resetPasswordForEmail = async () => ({ error: { status: 429, code } });
    assert.equal(await flow.sendRecovery(email), undefined);
    assert.equal(flow.getResendSeconds(), 60);
  }
});

test('five failed verifications pause the form for five minutes even across tabs', async t => {
  const { flow, auth, init, advance } = fixture(t);
  let attempts = 0;
  auth.verifyOtp = async () => { attempts++; return { error: {status: 403, message: 'private'} }; };
  for (let n=0;n<5;n++) await assert.rejects(flow.verifyEmailCode(email,otp,'invite'), n===4 ? /tentativas/ : /inválido/);
  const other=init();
  advance(299999);
  await assert.rejects(other.verifyEmailCode(email,otp,'recovery'), /tentativas/);
  assert.equal(attempts,5);
  advance(1);
  assert.equal(other.getAttemptSeconds(),0);
  await assert.rejects(other.verifyEmailCode(email,otp,'invite'), /inválido/);
  assert.equal(attempts,6);
});

test('network failures are sanitized and server throttling pauses verification immediately', async t => {
  const {flow, auth} = fixture(t);
  auth.verifyOtp = async () => { throw new Error('sensitive value ' + otp); };
  await assert.rejects(flow.verifyEmailCode(email,otp,'invite'), /conexão/);
  assert.equal(flow.getAttemptSeconds(), 0);
  auth.verifyOtp = async () => ({ error: { status:429 } });
  await assert.rejects(flow.verifyEmailCode(email,otp,'invite'), /tentativas/);
  assert.equal(flow.getAttemptSeconds(), 300);
});

test('fresh verification preserves leading zeros, rechecks MFA and cannot switch identities', async t => {
  const { flow, auth, user, calls, memory } = fixture(t);
  assert.equal(await flow.passwordPhase(null),'invalid');
  await flow.verifyEmailCode(email,otp,'recovery');
  assert.deepEqual(calls[0],{type:'recovery',email,token:otp});
  const grant = flow.current();
  assert.equal(grant.kind, 'recovery');
  assert.equal(await flow.passwordPhase(grant), 'mfa');
  auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data: {currentLevel:'aal2', nextLevel:'aal2'} });
  assert.equal(await flow.passwordPhase(grant), 'ready');
  user.id='other';
  assert.equal(await flow.passwordPhase(grant),'invalid');
  await flow.discard(grant);
  assert.equal(await flow.passwordPhase(grant),'invalid');
  assert.deepEqual(calls.at(-1),{scope:'local'});
  assert.doesNotMatch(JSON.stringify([...memory]), /@|012345|temporary/);
});

test('verification rejects the wrong address, missing invitation or absent assurance', async t => {
  const { flow, auth, user } = fixture(t);
  await assert.rejects(flow.verifyEmailCode('other@example.org',otp,'invite'));
  user.invited_at = null;
  await assert.rejects(flow.verifyEmailCode(email,otp,'invite'));
  assert.equal(flow.current(),null);
  await flow.verifyEmailCode(email,otp,'recovery');
  auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data:null });
  assert.equal(await flow.passwordPhase(flow.current()),'invalid');
});

test('verified session times out even if background timers are paused', async t => {
  const { flow, advance, auth } = fixture(t);
  await flow.verifyEmailCode(email,otp,'invite');
  const grant=flow.current();
  auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data: {currentLevel:'aal1',nextLevel:'aal1'} });
  assert.equal(await flow.passwordPhase(grant),'ready');
  advance(600000);
  assert.equal(flow.current(),null);
  assert.equal(await flow.passwordPhase(grant),'invalid');
  await flow.discard(grant);
});
