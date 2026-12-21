// Retain the request identity in memory until confirmation. No patient fields,
// photos or credentials are written to browser storage.
export function createSubmissionManager({ invoke, preparePhoto, solve, uuid = () => crypto.randomUUID(), now = () => performance.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  let pending = null;
  let submitting = false;
  return {
    async submit(patient, photo, website = '', onProgress) {
      if (submitting) throw new Error('Já existe um envio em andamento. Aguarde antes de tentar novamente.');
      submitting = true;
      try {
        const signature = JSON.stringify({ patient, website });
        const same = pending?.signature === signature && pending.photo === photo;
        if (pending?.receipt) {
          const receipt = await invoke({ action: 'status', ...pending.receipt });
          if (receipt.state === 'completed') {
            pending = null;
            if (same) return { ok: true, alreadyReceived: true };
            throw new Error('O envio anterior foi confirmado. Os dados atuais ainda não foram enviados; revise-os e clique novamente para iniciar outro cadastro.');
          }
          if (receipt.state === 'pending') throw new Error('O envio anterior ainda está sendo processado. Aguarde e tente confirmar novamente.');
          if (!same) throw new Error('Existe um envio sem confirmação. Mantenha os dados anteriores e tente confirmar novamente antes de iniciar outro cadastro.');
        }
        if (!same) {
          onProgress?.('Preparando envio…');
          const prepared = await preparePhoto(photo);
          pending = { id: uuid(), signature, photo, prepared, receipt: null };
        }
        // Reissued challenges keep the same request ID. Store the new receipt
        // only at dispatch, so a preparation failure cannot make an unsent
        // request look uncertain or replace the last actually sent receipt.
        const challenge = await invoke({ action: 'challenge', requestId: pending.id });
        const started = now();
        onProgress?.('Verificando envio seguro…');
        const proof = await solve(challenge, onProgress);
        await wait(Math.max(0, 1050 - (now() - started)));
        onProgress?.('Enviando cadastro…');
        pending.receipt = { token: challenge.token, proof };
        const result = await invoke({ action: 'submit', patient, photo: pending.prepared, website, ...pending.receipt });
        pending = null;
        return result;
      } finally {
        submitting = false;
      }
    },
  };
}
