import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const config = read('supabase/config.toml');
const templates = ['invite', 'recovery', 'confirmation', 'password_changed'];

for (const kind of templates) {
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
    assert.ok(subject && subject.length <= 70);
    assert.equal(html.match(/<title>([^<>]+)<\/title>/)?.[1], subject);
    assert.match(html, /<html lang="pt-BR">/);
    assert.match(html, /Tecido<span[^>]*>NO<\/span>/);
    assert.match(html, /@media only screen and \(max-width: 520px\)/);
    assert.doesNotMatch(html, /<(?:script|img|iframe|form|object|link|base)\b|\son\w+=|\burl\(|https?:|mailto:|data:|@import/i);
    assert.doesNotMatch(html, /@(?:gmail|hotmail)\.com|paciente|ferida|lesão|diab[eé]t/i);
    assert.equal(html.match(/<table\b/g)?.length, html.match(/<\/table>/g)?.length);
    const hrefs = [...html.matchAll(/\bhref="([^"]*)"/g)].map(match => match[1]);
    assert.deepEqual(hrefs, notification ? [] : ['{{ .ConfirmationURL }}']);
    assert.deepEqual(html.match(/\{\{[^}]+\}\}/g) ?? [], hrefs);
    if (notification) {
      assert.match(section, /^enabled = true$/m);
      assert.doesNotMatch(html, /<a\b/i);
    } else {
      const endpoint = 'https://example.supabase.co/auth/v1/verify?token=synthetic&type=' + kind +
        '&redirect_to=https%3A%2F%2Fexample.org%2Fredefinir-senha';
      const url = new URL(html.replace(hrefs[0], endpoint).match(/href="([^"]*)"/)[1]);
      assert.equal(url.href, endpoint);
      assert.equal(url.searchParams.get('redirect_to'), 'https://example.org/redefinir-senha');
    }
    if (kind === 'invite') {
      assert.match(html, /superadministrador/i);
      assert.match(html, /segundo fator/i);
    }
  });
}

test('templates preserve invitation-only access and use the existing password route', () => {
  assert.match(config.split('[auth]')[1].split(/\n\[/)[0], /^enable_signup = false$/m);
  assert.match(config.split('[auth.email]')[1].split(/\n\[/)[0], /^enable_signup = true$/m);
  assert.doesNotMatch(config, /^\[auth\.email\.smtp\]|xkeysib-|xsmtpsib-/im);
  assert.match(read('src/routes/AppRoutes.jsx'), /path="\/redefinir-senha"/);
  assert.match(read('src/pages/Login.jsx'), /resetPasswordForEmail[\s\S]*?\/redefinir-senha/);
  assert.match(read('supabase/functions/admin-invite/handler.ts'), /https:\/\/tecido-no-app-inky\.vercel\.app\/redefinir-senha/);
});
