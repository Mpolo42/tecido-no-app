import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const config = read('supabase/config.toml');
const subjects = {
  invite: 'Você foi convidado para a equipe Tecido-NO',
  recovery: 'Redefina sua senha do Tecido-NO',
  confirmation: 'Confirme seu cadastro no Tecido-NO',
  password_changed: 'Sua senha foi alterada com sucesso',
};

for (const [kind, expectedSubject] of Object.entries(subjects)) {
  test('auth email • ' + kind + ' uses a branded, private HTML template', () => {
    const notification = kind === 'password_changed';
    const header = '[auth.email.' + (notification ? 'notification' : 'template') + '.' + kind + ']';
    const parts = config.split(header);
    assert.equal(parts.length, 2);
    const section = parts[1].split('[')[0];
    const path = section.match(/^content_path = "\.\/([^"]+)"$/m)?.[1];
    assert.equal(path, 'supabase/templates/' + kind + '.html');
    const html = read(path);
    const subject = section.match(/^subject = "([^"]+)"$/m)?.[1];
    assert.equal(subject, expectedSubject);
    assert.equal(html.match(/<title>([^<>]+)<\/title>/)?.[1], subject);
    assert.match(html, /<html lang="pt-BR">/);
    assert.match(html, /Tecido<span[^>]*>NO<\/span>/);
    assert.match(html, /@media only screen and \(max-width: 520px\)/);
    assert.doesNotMatch(html, /<(?:a|script|img|iframe|form|object|link|base|svg|video|button)\b|\b(?:href|src|background|action|on\w+)\s*=|\burl\(|https?:|mailto:|data:|@import|www\.|http-equiv/i);
    assert.doesNotMatch(html, /@(?:gmail|hotmail)\.com|paciente|ferida|lesão|diab[eé]t/i);
    assert.equal(html.match(/<table\b/g)?.length, html.match(/<\/table>/g)?.length);
    assert.deepEqual(html.match(/\{\{[^}]+\}\}/g) ?? [], notification ? [] : ['{{ .Token }}']);
    assert.doesNotMatch(html, /\b(?:link|botão|clique)\b/i);
    if (notification) {
      assert.match(section, /^enabled = true$/m);
      assert.match(html, /Não reconhece essa alteração/);
    } else {
      const content = html.split('<h1 ')[1];
      // Keep a leading zero and let readers copy one uninterrupted code.
      assert.match(content.replace('{{ .Token }}', '012345'), /<strong [^>]*dir="ltr"[^>]*>012345<\/strong>/);
      assert.match(content, /6 dígitos/);
      assert.match(content, /10 minutos/);
      assert.match(content, /uma vez/);
      assert.match(content, /Não compartilhe o código/);
    }
    if (kind === 'invite') {
      assert.match(html, /Tenho um convite/);
      assert.match(html, /superadministrador/i);
      assert.match(html, /segundo fator/i);
    }
    if (kind === 'recovery') {
      assert.match(html, /Esqueci minha senha/);
      assert.match(html, /Já tenho um código/);
    }
  });
}

test('email Auth remains invitation-only with password recovery and MFA enabled', () => {
  assert.match(config.split('[auth]')[1].split(/\n\[/)[0], /^enable_signup = false$/m);
  assert.match(config.split('[auth.email]')[1].split(/\n\[/)[0], /^enable_signup = true$/m);
  assert.doesNotMatch(config, /^\[auth\.email\.smtp\]|xkeysib-|xsmtpsib-/im);
  const totp = config.split('[auth.mfa.totp]')[1].split(/\n\[/)[0];
  assert.match(totp, /^enroll_enabled = true$/m);
  assert.match(totp, /^verify_enabled = true$/m);
});

test('email OTP lifetime, size and limits match the instructions shown to recipients', () => {
  const email = config.split('[auth.email]')[1].split(/\n\[/)[0];
  assert.match(email, /^otp_length = 6$/m);
  assert.match(email, /^otp_expiry = 600$/m);
  assert.match(email, /^max_frequency = "1m"$/m);
  assert.match(email, /^secure_password_change = true$/m);
  const limits = config.split('[auth.rate_limit]')[1].split(/\n\[/)[0];
  assert.match(limits, /^token_verifications = 10$/m);
  assert.match(limits, /^email_sent = 30$/m);
});
