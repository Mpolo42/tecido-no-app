export default function PhotoGuide() {
  return <details className="rounded-xl border border-slate-200 text-sm text-slate-700">
    <summary className="cursor-pointer p-3 min-h-11 text-indigo-800 font-semibold">Como fotografar e imprimir o marcador</summary>
    <div className="px-4 pb-4 space-y-3">
      <div className="flex gap-3 items-center">
        <img src="/escala-tecido-no.svg" className="w-16 h-16 shrink-0" alt="Exemplo de marcador quadrado com núcleo preto" />
        <p>Imprima em tamanho real e confira com uma régua se o lado preto externo mede 2 cm. A imagem na tela serve apenas de exemplo.</p>
      </div>
      <a href="/marcador-tecido-no.pdf" target="_blank" rel="noopener noreferrer" className="inline-block font-bold text-indigo-800 underline py-2">Abrir folha para impressão (PDF)</a>
      <p>Use um marcador por foto, inteiro, ao lado da ferida e no mesmo plano, sem contato com ela. Centralize uma única ferida. Fotografe de frente, com boa iluminação e foco, sem sombras ou reflexos.</p>
      <p>Não retire curativos nem toque na ferida para fotografar. Siga as orientações da equipe. É possível guardar uma foto sem marcador, mas a estimativa automática ficará indisponível.</p>
    </div>
  </details>;
}
