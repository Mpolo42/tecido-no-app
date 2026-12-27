import { supabase } from '../supabaseClient';

export const showCode = code => code?.match(/.{1,4}/g)?.join('-') || '';
export async function portalRequest(body, signal) {
  const { data, error, response } = await supabase.functions.invoke('patient-portal', { body, signal });
  if (error) {
    let message = 'Não foi possível confirmar a operação. Verifique a conexão e tente novamente.';
    try { message = (await error.context.json()).message || message; } catch { /* Use fallback. */ }
    throw new Error(message);
  }
  if (body.action === 'view' && data instanceof Blob) {
    const type = response?.headers.get('X-Photo-Type');
    if (!type || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new Error('Formato de imagem indisponível.');
    return data.slice(0, data.size, type);
  }
  if (!data?.ok) throw new Error('Não foi possível concluir a operação.');
  return data;
}
