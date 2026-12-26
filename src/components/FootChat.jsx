import { useEffect, useId, useRef, useState } from 'react';
import { MessageCircle, Send, Trash2, X } from 'lucide-react';
import { FOOT_CHAT_LIMIT, FOOT_CHAT_SHORTCUTS, getFootChatReply } from '../lib/footChat';

const welcome = getFootChatReply('');
const HISTORY_LIMIT = 8;

function Sources({ sources }) {
  if (!sources.length) return null;
  return (
    <ul aria-label="Fontes desta orientação" className="mt-3 space-y-2 border-t border-slate-200 pt-3 text-sm">
      {sources.map((source) => (
        <li key={source.url}>
          <a href={source.url} target="_blank" rel="noopener noreferrer" className="rounded text-indigo-800 underline decoration-indigo-300 underline-offset-4 hover:text-indigo-950">
            {source.title}<span className="sr-only"> (abre em nova aba)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default function FootChat() {
  const dialog = useRef(null);
  const trigger = useRef(null);
  const input = useRef(null);
  const form = useRef(null);
  const end = useRef(null);
  const sequence = useRef(0);
  const titleId = useId();
  const descriptionId = useId();
  const questionId = useId();
  const helpId = useId();
  const errorId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (dialog.current?.open && entries.length) end.current?.scrollIntoView({ block: 'nearest' });
  }, [entries]);

  const clear = () => {
    setQuestion('');
    setEntries([]);
    setError('');
    sequence.current = 0;
  };

  const open = () => {
    dialog.current.showModal();
    setIsOpen(true);
    input.current?.focus();
  };

  const close = () => dialog.current?.close();

  const closed = () => {
    clear();
    setIsOpen(false);
    trigger.current?.focus();
  };

  const answer = (text) => {
    if (!text.trim()) {
      setError('Escreva uma pergunta geral ou escolha um tema abaixo.');
      input.current?.focus();
      return;
    }
    const response = getFootChatReply(text);
    const id = ++sequence.current;
    // Store only a predefined reply and its topic. Never retain or echo the
    // operator's free text, which might unintentionally contain personal data.
    setQuestion('');
    setError('');
    setEntries((previous) => [...previous.slice(-(HISTORY_LIMIT - 1)), { id, response }]);
    input.current?.focus();
  };

  const submit = (event) => {
    event.preventDefault();
    answer(question);
  };

  const inputKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      form.current?.requestSubmit();
    }
  };

  return (
    <>
      <button ref={trigger} type="button" onClick={open} aria-haspopup="dialog" aria-expanded={isOpen} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-bold text-indigo-800 transition hover:bg-indigo-100">
        <MessageCircle aria-hidden="true" className="h-5 w-5 shrink-0" />
        Chat educativo
      </button>

      <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId} onClose={closed} onCancel={(event) => { event.preventDefault(); close(); }} className="m-auto h-[min(46rem,92dvh)] max-h-[92dvh] w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/60">
        <div className="flex h-full min-h-0 flex-col">
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6">
            <div>
              <p className="mb-1 text-sm font-semibold text-indigo-700">Chat educativo</p>
              <h2 id={titleId} className="text-xl font-extrabold leading-snug text-slate-950 sm:text-2xl">Cuidados com o pé diabético</h2>
              <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-slate-600">Orientações gerais com fontes oficiais. Não substitui uma avaliação de saúde.</p>
            </div>
            <button type="button" onClick={close} aria-label="Fechar e apagar a conversa" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-200">
              <X aria-hidden="true" className="h-6 w-6" />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
            <aside aria-label="Limites deste espaço" className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm leading-relaxed text-indigo-950">
              <p>Não escreva nomes, telefone, CPF, endereço ou informações de prontuário. Não envie imagens. As perguntas são usadas apenas para escolher orientações educativas e não ficam no histórico.</p>
              <p className="mt-2 font-semibold">A conversa é apagada ao fechar. Nenhuma mensagem é enviada a um serviço de chat.</p>
            </aside>

            <section aria-label="Escolha um tema" className="my-5">
              <h3 className="mb-3 text-sm font-bold text-slate-800">Escolha um tema para começar</h3>
              <div className="flex flex-wrap gap-2">
                {FOOT_CHAT_SHORTCUTS.map((shortcut) => (
                  <button key={shortcut} type="button" onClick={() => answer(shortcut)} className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-sm font-semibold text-indigo-800 hover:border-indigo-400 hover:bg-indigo-50">
                    {shortcut}
                  </button>
                ))}
              </div>
            </section>

            {!entries.length && (
              <section aria-label="Como usar o chat" className="rounded-2xl border border-slate-200 p-4">
                <h3 className="font-bold text-slate-950">{welcome.title}</h3>
                <p className="mt-2 text-base leading-relaxed text-slate-700">{welcome.text}</p>
                <Sources sources={welcome.sources} />
              </section>
            )}

            <div role="log" aria-label="Orientações desta conversa" aria-live="polite" aria-relevant="additions" className="space-y-4">
              {entries.map(({ id, response }) => (
                <article key={id} aria-label={response.title} className={`rounded-2xl border p-4 ${response.urgent ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-slate-50'}`}>
                  <p className="mb-2 text-xs font-bold text-slate-600">Orientação {id} · tema identificado</p>
                  <h3 className={`text-base font-extrabold ${response.urgent ? 'text-rose-950' : 'text-slate-950'}`}>{response.title}</h3>
                  <p className="mt-2 text-base leading-relaxed text-slate-800">{response.text}</p>
                  <Sources sources={response.sources} />
                </article>
              ))}
            </div>
            <div ref={end} aria-hidden="true" />
          </div>

          <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
            <form ref={form} onSubmit={submit}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={questionId} className="text-sm font-bold text-slate-900">Sua pergunta sobre os pés</label>
                <button type="button" disabled={!entries.length && !question} onClick={() => { clear(); input.current?.focus(); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">
                  <Trash2 aria-hidden="true" className="h-4 w-4" />Limpar conversa
                </button>
              </div>
              <div className="flex items-end gap-2">
                <textarea ref={input} id={questionId} rows={2} maxLength={FOOT_CHAT_LIMIT} value={question} onChange={(event) => { setQuestion(event.target.value); setError(''); }} onKeyDown={inputKeyDown} aria-invalid={Boolean(error)} aria-describedby={`${helpId}${error ? ` ${errorId}` : ''}`} placeholder="Ex.: como escolher calçados para os pés?" className="min-h-20 min-w-0 flex-1 resize-none rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-base leading-relaxed placeholder:text-slate-500 focus:border-indigo-600" />
                <button type="submit" disabled={!question.trim()} aria-label="Enviar pergunta" className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-700 px-3 text-white hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-600">
                  <Send aria-hidden="true" className="h-5 w-5" /><span className="ml-2 hidden text-sm font-bold sm:inline">Enviar</span>
                </button>
              </div>
              {error && <p id={errorId} role="alert" className="mt-2 text-sm font-semibold text-rose-800">{error}</p>}
              <p id={helpId} className="mt-2 text-xs leading-relaxed text-slate-600">Enter envia · Shift+Enter pula uma linha · Esc fecha e apaga. Até {FOOT_CHAT_LIMIT} caracteres. São mantidas apenas as últimas {HISTORY_LIMIT} orientações enquanto o chat está aberto.</p>
            </form>
          </footer>
        </div>
      </dialog>
    </>
  );
}
