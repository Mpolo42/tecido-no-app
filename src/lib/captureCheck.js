import { detectScale } from './autoScale.js';
import { analyzeFrame } from './automaticSeries.js';
import { proposeContour } from './segmentModel.js';

// Guidance only. Never return geometry, a diagnosis, an area or a numeric score.
export function inspectFrame(frame) {
  if (!Number.isInteger(frame?.width) || !Number.isInteger(frame?.height) ||
      Math.min(frame.width,frame.height) < 1 || Math.max(frame.width,frame.height) > 800 ||
      !(frame.data instanceof Uint8ClampedArray) || frame.data.length !== 4*frame.width*frame.height) {
    return {marker:false, automatic:false, issue:'unavailable', lighting:null};
  }
  const marker = Boolean(detectScale(frame));
  const automatic = !analyzeFrame(frame).issue;
  const hint = proposeContour(frame);
  let dark = 0, bright = 0, count = 0;
  const { width, height, data } = frame;
  const half = Math.min(width,height)*0.32;
  for (let y = Math.floor(height/2-half); y < height/2+half; y++) {
    for (let x = Math.floor(width/2-half); x < width/2+half; x++) {
      const j = 4*(y*width+x);
      const light = (77*data[j]+150*data[j+1]+29*data[j+2])/256;
      if (light < 22) dark++;
      if (light > 242) bright++;
      count++;
    }
  }
  const lighting = count && (dark+bright)/count > 0.025 ? (dark > bright ? 'dark':'bright') : null;
  return {marker, automatic, issue:hint.issue || null, lighting};
}

// Session only. A usable retake here means the existing automatic outline
// check passed. Series alignment is separate and may still fail.
export function retakeStats(previous, result) {
  const total = previous?.total ?? 0, usable = previous?.usable ?? 0;
  const known = result.issue !== 'unavailable' && typeof result.automatic === 'boolean';
  const retry = known && previous?.failed === true;
  return {
    total: total + Number(retry),
    usable: usable + Number(retry && result.automatic),
    failed: known ? !result.automatic : previous?.failed === true,
  };
}

export const guidance = {
  dark:'Há sombras fortes no centro. Busque luz uniforme, sem flash direto.',
  bright:'Há áreas claras demais no centro. Evite reflexos e luz direta.',
  multiple:'Há mais de uma região possível. Enquadre uma única ferida e mantenha a pele ao redor visível.',
  border:'A região parece grande ou cortada. Afaste um pouco a câmera e centralize a ferida.',
  irregular:'O limite da região ficou irregular. Confira o foco e fotografe de frente.',
  contrast:'A imagem tem pouco contraste. Confira a iluminação.',
  weak:'Não foi possível distinguir uma borda. Confira o foco e a posição da câmera.',
  resolution:'A imagem tem poucos detalhes. Prefira a foto original, sem recortes estreitos.',
  unavailable:'A verificação local não terminou. Confira a imagem antes de enviar.',
};
