import { useEffect, useState } from 'react';
import { compareSeries } from '../lib/automaticSeries';
import { measurePrivatePhoto } from '../lib/frameAnalysis';

const titles = {
  increasing: 'Área aparente em aumento', decreasing: 'Área aparente em redução',
  stable: 'Pequena variação de área', uncertain: 'Comparação inconclusiva',
};
const relativeTitles = {
  increasing: 'Aumento visual aparente', decreasing: 'Redução visual aparente',
  stable: 'Pouca variação visual', uncertain: 'Comparação inconclusiva',
};
const reasons = {
  alignment: 'Os detalhes ao redor da ferida não coincidem o suficiente. Tente repetir a posição com a sobreposição da câmera ou inclua o marcador nas três fotos.',
  lighting: 'A iluminação ou as cores ao redor mudaram demais para uma comparação visual confiável.',
  scale: 'A imagem não tem uma escala reconhecida nem um contorno claro para o modo visual. Centralize a ferida, confira o foco e deixe a pele ao redor visível.',
  outline: 'Não foi possível distinguir um contorno único. Confira a luz, o foco e a posição da ferida no centro da imagem.',
  resolution: 'A resolução da imagem não permite identificar o contorno com segurança.',
  duplicate: 'Há imagens repetidas na sequência. Use fotos de momentos diferentes.',
  disagreement: 'A estimativa diverge da medição da equipe. Peça uma revisão.',
  unavailable: 'Não foi possível abrir as imagens. Verifique a conexão e atualize o histórico.',
};
const day = value => value.split('-').reverse().join('/');
const amount = value => value < 0.01 ? '< 0,01' : value.toLocaleString('pt-BR', {maximumFractionDigits: 2});
const percent = value => value.toLocaleString('pt-BR', {maximumFractionDigits: 1, signDisplay: 'exceptZero'}) + '%';

function Chart({ samples, show, visual, useReviews }) {
  const key = visual ? 'relative' : 'area';
  const maximum = Math.max(...samples.map(s => s[key]));
  return <ol className="grid gap-3">
    {samples.map(sample => <li key={sample.date} className="space-y-1">
      <div className="flex justify-between gap-2 text-sm tabular-nums">
        <time dateTime={sample.date}>{day(sample.date)}</time>
        {visual ? <span>{sample === samples[0] ? 'Referência' : 'Comparação'}</span> :
          <strong>{amount(sample.area)} cm²</strong>}
      </div>
      {maximum > 0 && <div className="h-2 rounded-full bg-indigo-100" aria-hidden="true">
        <div className="h-full rounded-full bg-indigo-600" style={{width: (100 * sample[key] / maximum) + '%'}} />
      </div>}
      {show && <img alt={(useReviews ? 'Foto com contorno revisado de ' : 'Foto com contorno automático de ') + day(sample.date)} className="w-full max-h-72 object-contain rounded-lg mt-2 bg-slate-100" src={sample.thumbnail} />}
    </li>)}
  </ol>;
}

export default function AutomaticComparison({ series, useReviews=false }) {
  const [result, setResult] = useState(null);
  const [show, setShow] = useState(false);
  const visual = result?.mode === 'visual';
  useEffect(() => {
    if (series.length < 3) return;
    const controller = new AbortController();
    const signal = controller.signal;
    compareSeries(series, (photo, abort) => measurePrivatePhoto(photo, abort, useReviews), signal)
      .then(data => { if (!signal.aborted) setResult(data); })
      .catch(() => { if (!signal.aborted) setResult({ status: 'uncertain', issue: 'unavailable' }); });
    return () => controller.abort();
  }, [series, useReviews]);
  return <section aria-label="Comparação automática" className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-4 sm:p-5 space-y-3">
    <p className="text-sm text-indigo-800 font-bold">{useReviews ? 'Contornos revisados · comparação visual experimental' : 'Análise automática · experimental'}</p>
    {series.length < 3 ? <>
      <h3 className="text-xl font-bold">{series.length} de 3 datas registradas</h3>
      <progress className="w-full h-2 accent-indigo-600" value={series.length} max={3} aria-label="Datas registradas" />
      <p>A comparação começa na terceira data. Fotografe a mesma ferida em dias diferentes. Com o marcador de 2 cm nas três fotos, estimamos a área. Sem ele, tentamos uma comparação visual.</p>
    </> : !result ? <p role="status" className="font-semibold">Comparando as três fotos mais recentes…</p> : <>
      {result.mode && <div className="inline-flex rounded-lg bg-white px-3 py-2 text-sm font-semibold text-indigo-900 border border-indigo-100">
        {visual ? 'Modo visual · sem escala completa' : 'Modo com marcador · 2 cm'}
      </div>}
      <h3 role="status" className="font-bold text-xl text-slate-950">{(visual ? relativeTitles : titles)[result.status]}</h3>
      {result.issue ? <div className="space-y-2">
        {result.date && <p className="font-semibold">Foto de {day(result.date)}</p>}
        <p>{reasons[result.issue]}</p>
        {result.issue !== 'unavailable' && !useReviews && <p className="text-sm">Você pode enviar outra foto do mesmo dia, se disponível, ou abrir “Ver foto” para solicitar uma revisão. O histórico foi preservado.</p>}
      </div> : <>
        {visual && <p className="text-sm">A comparação usa detalhes ao redor da região central para compensar mudanças de distância e posição. O resultado descreve apenas a aparência relativa nas três datas.</p>}
        {!visual && result.status !== 'uncertain' && <p className="text-sm"><strong className="text-2xl tracking-tight tabular-nums mr-1">{percent(result.observedChangePercent)}</strong> da primeira à última estimativa</p>}
        <Chart samples={result.samples} show={show} visual={visual} useReviews={useReviews} />
        {result.details?.inconsistent && <p className="text-sm">A iluminação ou a pele ao redor variou entre as fotos. Confira os contornos com a equipe.</p>}
        {(result.details?.shapeChanged || result.details?.colorChanged) && <p className="text-sm text-slate-700">
          {result.details.shapeChanged && 'O formato do contorno variou. '}
          {result.details.colorChanged && 'O contraste de cor com a pele ao redor mudou. '}
          A luz e a posição do pé também podem causar essas diferenças.
        </p>}
        <button type="button" onClick={() => setShow(v => !v)} aria-expanded={show} className="min-h-11 font-semibold underline text-indigo-800">{show ? 'Ocultar contornos' : 'Ver contornos'}</button>
        {useReviews && show && <p className="text-sm">A linha clara mostra o contorno confirmado pela equipe em cada data.</p>}
        {!useReviews && show && <p className="text-sm">A linha clara indica a região estimada. Se a linha não acompanhar a borda da ferida, desconsidere o resultado e peça uma revisão.</p>}
        {!useReviews && result.status === 'increasing' && <p role="alert" className="bg-amber-100 p-3 text-amber-950 rounded-xl font-bold">{visual ? 'A região parece maior nas fotos.' : 'A área estimada aumentou.'} Entre em contato com a equipe hoje.</p>}
        {result.status === 'uncertain' && <p>As três fotos não indicam uma tendência consistente. Peça uma revisão à equipe.</p>}
      </>}
    </>}
    <details className="text-sm text-slate-700">
      <summary className="cursor-pointer text-indigo-800 font-semibold py-2">Como funciona a comparação?</summary>
      <p>O navegador usa o último envio de cada uma das três datas de captura mais recentes. {useReviews ? 'O modo visual tenta alinhar as imagens usando detalhes em comum fora dos três contornos confirmados. Uma comparação sem escala completa não fornece medidas em cm².' : 'A comparação agrupa cores para estimar a região central. O novo modelo auxilia a revisão profissional. Nenhuma sugestão entra diretamente na análise automática. Se houver um marcador em todas as imagens, ele fornece a escala. Caso contrário, o modo visual procura detalhes comuns fora do contorno nas três fotos.'} Sem alinhamento suficiente, a comparação fica inconclusiva. A luz, o ângulo, a curvatura do pé e a impressão podem alterar o resultado.</p>
      <p className="mt-2">As estimativas são temporárias. Quando as três fotos têm medições da equipe, prevalece a análise profissional. A equipe pode rever o histórico no painel. Não há envio de alerta de emergência.</p>
    </details>
    <p className="text-sm text-slate-700">Uma redução aparente não garante melhora clínica. O modelo não foi validado em pacientes e não avalia infecção, profundidade nem grau de Wagner.</p>
  </section>;
}
