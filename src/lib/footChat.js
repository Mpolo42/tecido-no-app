// Biblioteca educativa local. As fontes oficiais foram conferidas durante a
// implementação; não há chamadas de rede, prontuários nem geração de diagnóstico.
export const FOOT_CHAT_LIMIT = 500;
export const FOOT_CHAT_SHORTCUTS = Object.freeze([
  'Como cuidar dos pés todos os dias?',
  'Quais sinais exigem urgência?',
  'Que calçados e meias usar?',
  'Como agir se aparecer uma ferida?',
]);

const SOURCES = {
  autocuidado: {
    title: 'Ministério da Saúde · cuidados com o pé diabético',
    url: 'https://bvsms.saude.gov.br/pe-diabetico-3/',
  },
  manual: {
    title: 'Ministério da Saúde · Manual do pé diabético (PDF)',
    url: 'https://www.gov.br/saude/pt-br/centrais-de-conteudo/publicacoes/guias-e-manuais/2016/manual-do-pe-diabetico.pdf',
  },
  complicacoes: {
    title: 'Ministério da Saúde · complicações do diabetes',
    url: 'https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/d/diabetes/complicacoes/complicacoes',
  },
  alerta: {
    title: 'NHS · sinais que precisam de atendimento urgente (inglês)',
    url: 'https://www.nhft.nhs.uk/foot-service/ak-test-form-8988/',
  },
  agir: {
    title: 'NHS · mudanças no pé: quando procurar ajuda (inglês)',
    url: 'https://www.qehkl.nhs.uk/services/diabetes/im-worried-about-my-foot/',
  },
};

const REPLIES = {
  inicio: {
    title: 'Cuidados com os pés em quem tem diabetes',
    text: 'Posso mostrar orientações gerais sobre cuidados diários, calçados, sensibilidade, feridas e sinais de alerta. Não avalio casos, fotos ou graus de lesão. Para decisões sobre sua saúde, procure a equipe que acompanha você.',
    sources: ['complicacoes', 'manual'],
  },
  alerta: {
    title: 'Sinais que exigem atendimento rápido',
    text: 'Se houver pé muito vermelho, quente ou inchado, pus, mau cheiro, pele escurecida ou mudança súbita de cor, frio ou sensibilidade, procure um serviço de urgência agora. Febre ou mal-estar junto de uma ferida também exigem atendimento imediato. Não espere pelo chat, mesmo sem dor.',
    sources: ['alerta', 'agir'], urgent: true,
  },
  rotina: {
    title: 'Observar os pés diariamente',
    text: 'Olhe os pés todos os dias, inclusive a sola e entre os dedos. Procure cortes, bolhas, rachaduras e mudanças de cor. Use um espelho ou peça ajuda se necessário. Informe alterações à equipe de saúde.',
    sources: ['autocuidado'],
  },
  higiene: {
    title: 'Higiene e pele',
    text: 'Lave os pés com água morna, nunca quente, e seque com cuidado, inclusive entre os dedos. A hidratação da pele não deve incluir os espaços entre os dedos. Se houver ferida, peça orientação específica à equipe.',
    sources: ['autocuidado'],
  },
  calcados: {
    title: 'Calçados e meias',
    text: 'Evite andar descalço. Prefira calçados confortáveis que protejam os pés, sem apertar, e confira o interior antes de calçar. Use meias sem costuras que machuquem. A equipe pode orientar adaptações se houver perda de sensibilidade ou deformidades.',
    sources: ['autocuidado', 'manual'],
  },
  unhas: {
    title: 'Unhas e calos',
    text: 'Não corte calos nem tente removê-los em casa. Peça à equipe orientação para unhas e calos, sobretudo se houver dificuldade para enxergar, alcançar os pés ou sentir a pele. Unha machucada ou inflamada precisa de avaliação.',
    sources: ['autocuidado', 'manual'],
  },
  sensibilidade: {
    title: 'Sensibilidade e circulação',
    text: 'O diabetes pode afetar os nervos e a circulação dos pés. Isso pode diminuir a sensibilidade, e uma lesão pode não doer. Formigamento ou dormência precisam ser avaliados pela equipe; o chat não determina a causa. Mudanças súbitas pedem atendimento urgente.',
    sources: ['complicacoes', 'alerta'],
  },
  ferida: {
    title: 'Feridas e curativos',
    text: 'Se apareceu uma ferida, corte ou bolha no pé, entre em contato com a equipe de saúde hoje, mesmo que pareça pequeno ou não doa. O tipo de curativo e a frequência de troca dependem de avaliação. Não use uma orientação genérica para substituir o plano da equipe.',
    sources: ['agir', 'manual'],
  },
  avaliacao: {
    title: 'A avaliação precisa ser clínica',
    text: 'Não confirmo diagnóstico, infecção ou grau de uma lesão, inclusive Wagner, por conversa ou foto. A avaliação dos pés inclui história clínica, exame da lesão, sensibilidade e circulação. Peça à equipe a avaliação e a classificação adequadas ao seu caso.',
    sources: ['manual'],
  },
  tratamento: {
    title: 'Medicamentos e procedimentos',
    text: 'Não indico remédios, doses, pomadas, coberturas ou procedimentos para o pé diabético. A escolha depende da avaliação de um profissional habilitado. Confirme o plano com sua equipe antes de iniciar ou mudar um tratamento.',
    sources: ['autocuidado', 'manual'],
  },
  acompanhamento: {
    title: 'Avaliação periódica dos pés',
    text: 'Peça que a equipe examine seus pés nas consultas. A frequência de reavaliação depende do risco e das alterações encontradas. Se surgir uma mudança ou ferida, procure a equipe sem esperar a consulta de rotina.',
    sources: ['manual', 'agir'],
  },
  privacidade: {
    title: 'Pergunte sem dados pessoais',
    text: 'Não informe nome, telefone, CPF, endereço, e-mail ou dados de prontuário. Refaça a pergunta de forma geral sobre cuidados com os pés em quem tem diabetes. Este chat não consulta cadastros nem analisa imagens.',
    sources: [],
  },
  escopo: {
    title: 'Este espaço trata apenas de pé diabético',
    text: 'Posso ajudar com orientações educativas sobre os pés em quem tem diabetes. Escolha um dos temas sugeridos ou reformule a pergunta. Para outros sintomas ou dúvidas de saúde, procure um profissional. Situações urgentes precisam de atendimento presencial.',
    sources: [],
  },
  limite: {
    title: 'Faça uma pergunta mais curta',
    text: `Use até ${FOOT_CHAT_LIMIT} caracteres, sem dados pessoais, para perguntar sobre cuidados com os pés em quem tem diabetes.`,
    sources: [],
  },
};

function normalize(input) {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// This is a small topic router, not symptom triage or a clinical risk score.
// Alert replies stay conditional: keyword matching cannot assess an individual.
export function classifyFootQuestion(input) {
  if (typeof input !== 'string' || !input.trim()) return 'inicio';
  if (input.length > FOOT_CHAT_LIMIT) return 'limite';
  const text = normalize(input);
  const explicitFoot = /\b(pe|pes|calcanhar\w*|sola|tornozelo\w*)\b/.test(text);
  const footContext = explicitFoot || /\b(dedo\w*|ferida\w*|ulcera\w*|curativo\w*|bolha\w*|unha\w*)\b/.test(text);
  const otherLocation = /\b(cabeca|peito|braco\w*|mao|maos|barriga|dente\w*|olho\w*|ouvido\w*|joelho\w*|cotovelo\w*|gravidez)\b/.test(text);
  if ((otherLocation && !explicitFoot) || /\b(cachorro\w*|gato\w*|veterinar\w*|animal|animais)\b/.test(text)) return 'escopo';
  const alarmText = text.replace(/\bagua (?:muito )?quente\b/g, 'agua');
  const danger = /\b(pus|purulent\w*|secrec(?:ao|oes)|mau cheiro|mal cheiro|cheiro (?:ruim|forte|estranho)|odor forte|fedor\w*|gangren\w*|necros\w*|pele escura|dedo preto|dedo roxo|febre|calafrio\w*|mal estar|vermelh\w*|avermelh\w*|inch\w*|infecc\w*|infectad\w*|mud(?:ou|ando|anca) de cor|dor (?:muito )?(?:forte|intensa)|sangrand\w*)\b/.test(alarmText)
    || /\b(?:pe|pes|dedo\w*)\b.{0,40}\b(?:quente\w*|gelad\w*|frio\w*|pret\w*|rox\w*|azul\w*|palid\w*|escur\w*)\b/.test(alarmText)
    || /\b(?:subit\w*|repentin\w*|de repente)\b.{0,50}\b(?:dor|dorm\w*|sensibil\w*|cor|frio|incha\w*)\b/.test(alarmText);
  if ((footContext && danger) || /\b(sinais? (?:de )?(?:alerta|alarme)|urgencia|emergencia)\b/.test(text)
      || (!otherLocation && /\b(pus|gangren\w*|necros\w*|mau cheiro|mal cheiro)\b/.test(text))) return 'alerta';
  if (/\b(cpf|prontuario|meu nome|me chamo|meu telefone|meu endereco|whatsapp|email|e mail)\b/.test(text)
      || /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(input)
      || /(?:\d[\s().+-]*){10,}/.test(input)) return 'privacidade';
  if (/\b(bitcoin|criptomoeda\w*|politica|eleicao|futebol|horoscopo|programa\w*|javascript|python|receita de bolo|capital de|previsao do tempo|acoes na bolsa)\b/.test(text)) return 'escopo';
  if (/\b(insulina|glicemia|glicose|dieta|emagrecer|pressao arterial)\b/.test(text) && !footContext) return 'escopo';
  const relatedTopic = /\b(calcad\w*|sapato\w*|tenis|sandalia\w*|chinelo\w*|meia\w*|descalc\w*|calo\w*|cuticula\w*|podolog\w*|wagner|neuropat\w*)\b/.test(text);
  if (!footContext && !relatedTopic) return /^(oi|ola|bom dia|boa tarde|boa noite|ajuda|obrigad[oa])$/.test(text) ? 'inicio' : 'escopo';
  if (/\b(remedio\w*|medicamento\w*|antibiotico\w*|amoxicilina|cefalexina|pomada\w*|dose\w*|dosagem|receitar|prescrev\w*|comprimido\w*|insulina|sulfadiazina|iodo|agua oxigenada|desbrid\w*)\b/.test(text)) return 'tratamento';
  if (/\b(wagner|grau\w*|classifica\w*|diagnost\w*|analise (?:a |esta |minha )?foto|avaliar (?:a |esta |minha )?foto)\b/.test(text)) return 'avaliacao';
  if (/\b(dormenc\w*|dormen\w*|formig\w*|sensibil\w*|queimac\w*|neuropat\w*|circulac\w*|vascular\w*|nao sinto)\b/.test(text)) return 'sensibilidade';
  if (/\b(ferida\w*|ulcera\w*|curativo\w*|corte\w*|bolha\w*|machucad\w*|cicatriz\w*)\b/.test(text)) return 'ferida';
  if (/\b(calcad\w*|sapato\w*|tenis|sandalia\w*|chinelo\w*|meia\w*|descalc\w*)\b/.test(text)) return 'calcados';
  if (/\b(lavar|lavo|lavagem|limpar|limpeza|higien\w*|banho|agua|hidrat\w*|creme\w*|secar|seco)\b/.test(text)) return 'higiene';
  if (/\b(unha\w*|calo\w*|cuticula\w*|lixar|podolog\w*)\b/.test(text)) return 'unhas';
  if (/\b(consult\w*|retorno\w*|acompanh\w*|avaliacao|reavali\w*|exame\w*)\b/.test(text)) return 'acompanhamento';
  if (/\b(cuid\w*|prevenc\w*|prevenir|diari\w*|rotina|inspec\w*|examinar|observar|olhar)\b/.test(text)
      || /\bpe diabet\w*\b/.test(text)) return 'rotina';
  return /^(oi|ola|bom dia|boa tarde|boa noite|ajuda|obrigad[oa])$/.test(text) ? 'inicio' : 'escopo';
}

export function getFootChatReply(input) {
  const topic = classifyFootQuestion(input);
  const reply = REPLIES[topic];
  return {
    topic,
    title: reply.title,
    text: reply.text,
    urgent: reply.urgent === true,
    sources: reply.sources.map((key) => ({ ...SOURCES[key] })),
  };
}
