import { useEffect, useState } from 'react';
import { compareSeries } from '../lib/automaticSeries';
import { measurePrivatePhoto } from '../lib/frameAnalysis';

const titles = {
  increasing: 'Área aparente em aumento', decreasing: 'Área aparente em redução',
  stable: 'Pequena variação de área', uncertain: 'Comparação inconclusiva',
};
const reasons = {
  scale: 'O marcador de 2 cm não foi reconhecido. Confira se há um único marcador inteiro e nítido ao lado da ferida.',
  outline: 'Não foi possível distinguir um contorno único. Confira a luz, o foco e a posição da ferida no centro da imagem.',
  resolution: 'A resolução da imagem não permite identificar o contorno com segurança.',
  duplicate: 'Há imagens repetidas na sequência. Use fotos de momentos diferentes.',
  disagreement: 'A estimativa diverge da medição da equipe. Peça uma revisão.',
  unavailable: 'Não foi possível abrir as imagens. Verifique a conexão e atualize o histórico.',
};
const day = value => value.split('-').reverse().join('/');
const amount = value => value < 0.01 ? '< 0,01' : value.toLocaleString('pt-BR', {maximumFractionDigits: 2});
const percent = value => value.toLocaleString('pt-BR', {maximumFractionDigits: 1, signDisplay: 'exceptZero'}) + '%';

function Chart({ samples, show }) {
  const maximum = Math.max(...samples.map(s => s.area));
  return <ol className="grid gap-3">
    {samples.map(sample => <li key={sample.date} className="space-y-1">
      <div className="flex justify-between gap-2 text-sm tabular-nums">
        <time dateTime={sample.date}>{day(sample.date)}</time>
        <strong>{amount(sample.area)} cm²</strong>
      </div>
      <div className="h-2 rounded-full bg-indigo-100" aria-hidden="true">
        <div className="h-full rounded-full bg-indigo-600" style={{width: (100 * sample.area / maximum) + '%'}} />
      </div>
      {show && <img alt={'Foto com contorno automático de ' + day(sample.date)} className="w-full max-h-72 object-contain rounded-lg mt-2 bg-slate-100" src={sample.thumbnail} />}
    </li>)}
  </ol>;
}

export default function AutomaticComparison({ series }) {
  const [result, setResult] = useState(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (series.length < 3) return;
    const controller = new AbortController();
    const signal = controller.signal;
    compareSeries(series, measurePrivatePhoto, signal)
      .then(data => { if (!signal.aborted) setResult(data); })
      .catch(() => { if (!signal.aborted) setResult({ status: 'uncertain', issue: 'unavailable' }); });
    return () => controller.abort();
  }, [series]);
  return <section aria-label="Comparação automática" className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-4 sm:p-5 space-y-3">
    <p className="text-sm text-indigo-800 font-bold">Análise automática · experimental</p>
    {series.length < 3 ? <>
      <h3 className="text-xl font-bold">{series.length} de 3 datas registradas</h3>
      <progress className="w-full h-2 accent-indigo-600" value={series.length} max={3} aria-label="Datas registradas" />
      <p>A comparação começa na terceira data. Fotografe a mesma ferida em dias diferentes com o marcador de 2 cm visível em todas as fotos.</p>
    </> : !result ? <p role="status" className="font-semibold">Comparando as três fotos mais recentes…</p> : <>
      <h3 role="status" className="font-bold text-xl text-slate-950">{titles[result.status]}</h3>
      {result.issue ? <div className="space-y-2">
        {result.date && <p className="font-semibold">Foto de {day(result.date)}</p>}
        <p>{reasons[result.issue]}</p>
        {result.issue !== 'unavailable' && <p className="text-sm">Você pode enviar outra foto do mesmo dia, se disponível, ou pedir que a equipe revise as imagens. O histórico foi preservado.</p>}
      </div> : <>
        {result.status !== 'uncertain' && <p className="text-sm"><strong className="text-2xl tracking-tight tabular-nums mr-1">{percent(result.observedChangePercent)}</strong> da primeira à última estimativa</p>}
        <Chart samples={result.samples} show={show} />
        <button type="button" onClick={() => setShow(v => !v)} aria-expanded={show} className="min-h-11 font-semibold underline text-indigo-800">{show ? 'Ocultar contornos' : 'Ver contornos'}</button>
        {show && <p className="text-sm">A linha clara indica a região estimada. Se a linha não acompanhar a borda da ferida, desconsidere o resultado e peça uma revisão.</p>}
        {result.status === 'increasing' && <p role="alert" className="bg-amber-100 p-3 text-amber-950 rounded-xl font-bold">A área estimada aumentou. Entre em contato com a equipe hoje.</p>}
        {result.status === 'uncertain' && <p>As três estimativas não indicam uma tendência consistente. Peça uma revisão à equipe.</p>}
      </>}
    </>}
    <details className="text-sm text-slate-700">
      <summary className="cursor-pointer text-indigo-800 font-semibold py-2">Como funciona a comparação?</summary>
      <p>O navegador usa o último envio de cada uma das três datas de captura mais recentes. O marcador indica a escala. O modelo agrupa cores para estimar o contorno da região central e compara a área aparente. A luz, o ângulo, a curvatura do pé e a impressão podem alterar o resultado.</p>
      <p className="mt-2">As estimativas são temporárias. Quando as três fotos têm medições da equipe, prevalece a análise profissional. A equipe pode rever o histórico no painel. Não há envio de alerta de emergência.</p>
    </details>
    <p className="text-sm text-slate-700">A redução da área não garante melhora clínica. O modelo não foi validado em pacientes e não avalia infecção, profundidade nem grau de Wagner.</p>
  </section>;
}
