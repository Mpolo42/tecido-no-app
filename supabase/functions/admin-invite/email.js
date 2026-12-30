// Shared by the panel and the Edge Function. Patient login aliases are internal.
export function normalizeAdminEmail(value) {
  if (typeof value !== 'string' || /[^\x20-\x7e]/.test(value)) return '';
  const email = value.trim().toLowerCase();
  if (email.length > 254 || email.endsWith('.invalid') || email.includes('..')) return '';
  const parts = email.split('@');
  if (parts.length !== 2) return '';
  const [local, domain] = parts;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(local) || local.startsWith('.') || local.endsWith('.')) return '';
  const labels = domain.split('.');
  return labels.length > 1 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? email : '';
}
