import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validInvitation, validPortalPassword, validCaptureDate, loginAddress } from '../supabase/functions/_shared/portal.js';

test('only server-issued v4 invitation format accepted', () => {
  const token = '02409999-1111-4c00-a111-123456789012';
  assert.equal(validInvitation(token), true);
  for (const value of [token + ' ', '', false, 1234, token.replace('4c00','1c00'), {token}]) assert.equal(validInvitation(value), false);
});
test('login accepts staff email and canonicalizes the non-deliverable patient alias', () => {
  assert.equal(loginAddress('  admin@example.invalid '), 'admin@example.invalid');
  assert.equal(loginAddress('ABcd-1234-ABcd-1234'), 'abcd1234abcd1234@acesso.tecidono.invalid');
  assert.equal(loginAddress('ABcd 1234 ABcd 1234'), loginAddress('abcd1234abcd1234'));
  for (const code of ['abcd1234abcd12345','alert()','123',null,'#abcdef000012345']) assert.equal(loginAddress(code), '');
});
test('new patient passwords require all character classes and respect 6–12 limits', () => {
  for (const value of ['Aa2!bb','Aa2!bbBb4#zz']) assert.ok(validPortalPassword(value));
  for (const value of ['Aa2!b','Aa2!bbBb4#zz1','AA3!AA','Aa!!!aa','aaaaaa1!','Aabb22 ',null]) assert.equal(validPortalPassword(value),false);
});
test('capture date excludes invalid calendars, time-zone suffixes and future dates', () => {
  const today = new Date('2026-06-01T00:00:01Z');
  for (const value of ['2026-06-01','2024-02-29']) assert.equal(validCaptureDate(value,today), true);
  for (const value of ['2026-06-02','2025-02-29','2024-01-01Z','1899-12-31','', null]) assert.equal(validCaptureDate(value,today), false);
});
