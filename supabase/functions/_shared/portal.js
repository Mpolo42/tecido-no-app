const invitationFormat = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function validInvitation(value) {
  return typeof value === 'string' && invitationFormat.test(value);
}
export function validPortalPassword(value) {
  return typeof value === 'string' && Array.from(value).length >= 6 && Array.from(value).length <= 12 &&
    /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^a-zA-Z0-9\s]/.test(value);
}
export function loginAddress(input) {
  if (typeof input !== 'string') return '';
  if (input.trim().includes('@')) return input.trim();
  const code = input.toLowerCase().replace(/[-\s]/g, '');
  return /^[a-f0-9]{16}$/.test(code) ? code + '@acesso.tecidono.invalid' : '';
}
export function validCaptureDate(value, now = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value &&
    value >= '1900-01-01' && value <= now.toISOString().slice(0, 10);
}
