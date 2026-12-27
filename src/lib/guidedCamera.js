import { MAX_PHOTO_BYTES } from '../../supabase/functions/_shared/validation.js';

export function cameraConstraints(facing) {
  return {
    audio: false,
    video: {
      facingMode: { ideal: facing === 'user' ? 'user' : 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1440 },
    },
  };
}

export function releaseCamera(player, stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) track.stop();
  // A late permission grant must never clear a new preview on the same player.
  if (player.srcObject === stream) player.srcObject = null;
}

export function cameraError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Acesso à câmera bloqueado. Verifique a permissão do site no navegador ou escolha uma foto do aparelho.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Não foi encontrada uma câmera disponível neste aparelho.';
    case 'NotReadableError':
    case 'AbortError':
      return 'A câmera pode estar ocupada. Feche outros aplicativos que a utilizam e tente novamente.';
    default:
      return 'Não foi possível abrir a câmera. Tente novamente ou escolha uma foto do aparelho.';
  }
}

// The guide samples a small central crop and never prevents capture. The
// thresholds concern exposure and image edges only, not clinical features.
export function cameraHint({ data, width, height }) {
  let dark = 0, bright = 0, edges = 0;
  const size = width * height;
  let previous = 0;
  for (let i = 0; i < size; i++) {
    const j = i * 4;
    const light = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2]) >> 8;
    if (light < 24) dark++;
    if (light > 242) bright++;
    if (i % width && Math.abs(light - previous) > 24) edges++;
    previous = light;
  }
  if (dark > size * 0.45) return 'Pouca luz no centro. Procure iluminação uniforme.';
  if (bright > size * 0.35) return 'Há muita claridade no centro. Evite reflexos e luz direta.';
  if (edges < size * 0.003) return 'Confira o foco e segure o aparelho firme.';
  return 'Mantenha a ferida no centro e confira o foco antes de fotografar.';
}

// Draw only the live video, never the guide, comparison image or other DOM.
export async function capturePhoto(video, signal) {
  signal.throwIfAborted();
  const { videoWidth: width, videoHeight: height } = video;
  if (video.readyState < 2 || !width || !height) throw new Error('Aguarde a imagem da câmera.');
  const ratio = Math.min(1, 2048 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  try {
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.83, 0.73]) {
      const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      signal.throwIfAborted();
      if (jpeg?.type === 'image/jpeg' && jpeg.size > 0 && jpeg.size <= MAX_PHOTO_BYTES) {
        return new File([jpeg], 'foto-acompanhamento.jpg', { type: 'image/jpeg' });
      }
    }
    throw new Error('Não foi possível obter uma foto JPG de até 3 MB.');
  } finally {
    canvas.width = canvas.height = 0;
  }
}
