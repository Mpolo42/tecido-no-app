export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 12;
export const PASSWORD_HINT = `Use de ${PASSWORD_MIN} a ${PASSWORD_MAX} caracteres, incluindo uma letra maiúscula, uma minúscula, um número e um símbolo.`;

export function newPasswordError(password, confirmation) {
  // Count Unicode code points. Reject long pasted passwords without truncating them.
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN || length > PASSWORD_MAX) return PASSWORD_HINT;
  if (password !== confirmation) return 'As senhas não coincidem. Confira os dois campos.';
  return '';
}
