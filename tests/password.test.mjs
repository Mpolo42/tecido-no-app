import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newPasswordError, PASSWORD_HINT, PASSWORD_MIN } from '../src/lib/password.js';

test('password reset accepts 6 through 12 characters, without truncating input', () => {
  for (const n of [5, 6, 7, 11, 12, 13, 128]) {
    const password = 'Aa1!' + 'x'.repeat(n - 4);
    assert.equal(newPasswordError(password, password), n >= 6 && n <= 12 ? '' : PASSWORD_HINT);
  }
  assert.match(PASSWORD_HINT, /6 a 12 caracteres/);
});

test('confirmation is exact and supplementary Unicode characters count once', () => {
  const password = 'Aa1!' + '🌱'.repeat(8);
  assert.equal(newPasswordError(password, password), '');
  assert.equal(newPasswordError(password + 'x', password + 'x'), PASSWORD_HINT);
  assert.match(newPasswordError('Aa1!xx', 'Aa1!xx '), /não coincidem/);
});

test('Supabase Auth local minimum matches the form and retains strength controls', () => {
  const config = readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8');
  assert.match(config, new RegExp('^minimum_password_length = ' + PASSWORD_MIN + '$', 'm'));
  assert.match(config, /^password_requirements = "lower_upper_letters_digits_symbols"$/m);
  assert.match(config, /^secure_password_change = true$/m);
});
