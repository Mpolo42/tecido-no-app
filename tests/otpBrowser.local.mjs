// Only called by authEmails.local.mjs with the loopback Auth + Mailpit fixture.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { randomUUID } from 'node:crypto';

export async function testOtpBrowser({ anon, auth, service, received, authenticatorCode, email, factor }) {
  const origin = 'http://127.0.0.1:4173';
  const local = 'http://127.0.0.1:54321';
  process.env.VITE_SUPABASE_URL = local;
  process.env.VITE_SUPABASE_ANON_KEY = anon;
  await build({ logLevel: 'error' });
  const server = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true, open: false } });
  let browser, stage = 'launch';
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 360, height: 780 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', () => errors.push('page error'));
    await context.route('**/*', route => {
      const dest = new URL(route.request().url()).origin;
      return [origin, local].includes(dest) ? route.continue() : route.abort();
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const show = async name => page.getByRole('heading', { name, exact: true }).waitFor();
    const fit = async () => assert.ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth + 1));
    const confirm = async (address, code) => {
      await page.locator('#otp-email').fill(address);
      const field = page.locator('#email-otp');
      assert.equal(await field.getAttribute('autocomplete'), 'one-time-code');
      await field.fill(code);
      await button('Confirmar código').click();
    };
    const save = async password => {
      assert.equal(page.url(), origin + '/redefinir-senha');
      await page.locator('#new-password').fill(password);
      await page.locator('#confirm-password').fill(password);
      await button('Salvar nova senha').click();
      await page.getByRole('status').filter({ hasText: /Senha criada|Senha atualizada/ }).waitFor();
      assert.equal(page.url(), origin + '/login');
    };
    stage = 'direct reset rejected';
    await page.goto(origin + '/redefinir-senha');
    await page.getByRole('alert').filter({ hasText: 'verificação expirou' }).waitFor();
    assert.equal(await page.locator('#new-password').count(), 0);
    await page.goto(origin + '/login');
    stage = 'invitation on mobile';
    const address = 'invite-ui-' + randomUUID() + '@example.org';
    await auth('/invite', { email: address }, { session: service });
    await button('Tenho um convite').click();
    await fit();
    await confirm(address, await received('invite', address));
    await show('Criar senha da equipe');
    await fit();
    stage = 'invitation password';
    await save('Ui!7' + randomUUID().slice(0, 8));
    await received('password_changed', address);

    stage = 'recovery request and resend cooldown';
    await page.setViewportSize({ width: 1280, height: 850 });
    await button('Esqueci minha senha').click();
    await page.locator('#otp-email').fill(email);
    await button('Enviar código').click();
    await show('Confirme seu e-mail');
    assert.ok(await page.getByRole('button', {name: /Reenviar em/}).isDisabled());
    await page.reload();
    await button('Esqueci minha senha').click();
    assert.ok(await page.getByRole('button', {name: /Reenviar em/}).isDisabled());
    await button('Já tenho um código').click();
    stage = 'recovery code';
    await confirm(email, await received('recovery'));
    await show('Confirmação em duas etapas');
    assert.equal(await page.locator('#new-password').count(), 0);
    stage = 'second factor';
    await page.locator('#mfa-code').fill(authenticatorCode(factor.totp.secret));
    await button('Confirmar acesso').click();
    await show('Redefinir senha');
    await page.locator('#new-password').waitFor();
    await fit();
    stage = 'isolated password update';
    assert.ok(await page.evaluate(() => !Object.keys(localStorage).some(k => k.includes('auth-token'))));
    await save('Ui!9' + randomUUID().slice(0, 8));
    await received('password_changed');
    assert.equal(errors.length, 0);
    console.log('Browser passed mobile invite, desktop recovery, resend cooldown, MFA and isolated session checks.');
  } catch {
    // Browser locator exceptions can contain page data. Only report the phase.
    throw new Error('Local browser flow failed at ' + stage);
  } finally {
    await browser?.close();
    await server.close();
  }
}
