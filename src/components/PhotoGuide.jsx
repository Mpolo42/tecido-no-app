export default function PhotoGuide() {
  return <details className="rounded-xl border border-slate-200 text-sm text-slate-700">
    <summary className="cursor-pointer p-3 min-h-11 text-indigo-800 font-semibold">Como fotografar com ou sem marcador</summary>
    <div className="px-4 pb-4 space-y-3">
      <p><strong>Antes de enviar</strong> · Confira a prévia e o aviso de enquadramento. Se a foto não puder ser comparada, você ainda pode salvá-la. Abra “Ver foto” no histórico para solicitar uma revisão.</p>
      <p><strong>Sem marcador</strong> · Fotografe de frente e deixe visíveis os mesmos detalhes da pele ao redor. Repita a distância, a posição e a iluminação. Na câmera guiada, use “Sobrepor foto anterior” para alinhar o pé quando houver uma foto disponível.</p>
      <p><strong>Com marcador</strong> · Para obter uma estimativa em cm², inclua a referência nas três fotos.</p>
      <div className="flex gap-3 items-center">
        <img src="/escala-tecido-no.svg" className="w-16 h-16 shrink-0" alt="Exemplo de marcador quadrado com núcleo preto" />
        <p>Imprima em tamanho real e confira com uma régua se o lado preto externo mede 2 cm. A imagem na tela serve apenas de exemplo.</p>
      </div>
      <a href="/marcador-tecido-no.pdf" target="_blank" rel="noopener noreferrer" className="inline-block font-bold text-indigo-800 underline py-2">Abrir folha para impressão (PDF)</a>
      <p>Use um marcador por foto, inteiro, ao lado da ferida e no mesmo plano, sem contato com ela. Centralize uma única ferida. Fotografe de frente, com boa iluminação e foco, sem sombras ou reflexos.</p>
      <p>Não retire curativos nem toque na ferida para fotografar. Siga as orientações da equipe. Se a pele ao redor não tiver detalhes suficientes ou o ângulo mudar muito, a comparação poderá ser inconclusiva.</p>
    </div>
  </details>;
}
