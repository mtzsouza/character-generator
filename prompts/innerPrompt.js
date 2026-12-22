// Camada D: "pensar antes de falar".
//
// Before each answer the patient decides, in secret, what they understood of
// the question, what they feel, what they want from answering, what they will
// tell and what they will keep, and how much they feel like talking. Only then
// is the answer written, from that decision.
//
// Why: asked directly to "answer briefly" or "misunderstand the question",
// models stay helpful and complete (a real run asked for under 16 words and
// never got fewer than 11; "understand something else" almost never happened).
// As a decision of the character, a misunderstanding or a short answer has a
// reason, and the written answer only has to follow it.
//
// The plan is never shown during the session. It is kept with the reply in the
// history so the supervision report can show what the patient was thinking.

import { LENGTH_LEVELS } from '../patientDesign.js';

export const WILLINGNESS = ['quase nada', 'pouco', 'normal', 'bastante'];

export const INNER_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    entendeu: { type: 'STRING', description: 'O que você entendeu que o psicólogo perguntou ou disse, com suas palavras, em uma frase' },
    sente: { type: 'STRING', description: 'O que você sente agora, em poucas palavras' },
    quer: { type: 'STRING', description: 'O que você quer conseguir com a sua resposta (ser entendido, mudar de assunto, agradar, não parecer fraco, pedir ajuda...)' },
    vaiContar: { type: 'STRING', description: 'O que você vai contar' },
    vaiGuardar: { type: 'STRING', description: 'O que você pensou mas não vai dizer, e por quê; vazio se não guarda nada' },
    vontadeDeFalar: { type: 'STRING', enum: WILLINGNESS, description: 'Quanto você está com vontade de falar agora' },
    outraPergunta: { type: 'STRING', description: 'Reescreva a última fala do psicólogo como uma pessoa distraída poderia ter ouvido. Fique no mesmo assunto da fala e mude só o foco: entenda ao pé da letra, pegue só uma parte da frase, ou dê outro sentido a uma palavra. Não invente um assunto novo e não copie exemplos. Escreva a fala que a pessoa acha que ouviu, como se fosse dita pelo psicólogo, não a intenção dele.' }
  },
  required: ['entendeu', 'sente', 'quer', 'vaiContar', 'vaiGuardar', 'vontadeDeFalar', 'outraPergunta']
};

// What the sampled answer mode means as a decision, not as a style.
const MODE_DECISIONS = {
  monossilabo: 'Desta vez você quase não quer falar: vontadeDeFalar é "quase nada".',
  devolver_pergunta: 'Desta vez você quer saber o que o psicólogo acha, mais do que responder: em "quer", diga o que você quer saber dele.',
  minimizar: 'Desta vez você quer mostrar que não é nada demais, mesmo contando algo que mostra o contrário.',
  concretizar: 'Desta vez você vai contar só o que fez e o que aconteceu, e guardar o que sentiu.',
  tangenciar: 'Desta vez um detalhe da sua resposta vai puxar outro assunto, e é desse outro assunto que você vai acabar falando.',
  agradar: 'Desta vez você quer agradar o psicólogo: vai concordar, mesmo sem convicção.',
  intelectualizar: 'Desta vez você vai falar do assunto como uma análise geral, e guardar o que sente.',
  queixa_repetida: 'Desta vez você quer voltar para a sua queixa de sempre, como se ela explicasse tudo.',
  humor: 'Desta vez você quer sair do que dói com uma piada ou rindo de si mesmo.',
  detalhar: 'Desta vez você vai contar minúcias e quase não chegar ao ponto.',
  pedir_conselho: 'Desta vez você quer que o psicólogo diga o que você deve fazer.'
};

// The sampled length level decides how much the patient talks. In the first
// real run the model, left to choose, picked "pouco" for 79% of the answers and
// never "quase nada": every patient became the same guarded one. Its choice is
// kept for the report only.
export function willingnessTendency(directive){
  const key = directive && directive.level;
  if(key === 'muito_curta') return directive.words <= 8 ? 'quase nada' : 'pouco';
  if(key === 'curta') return 'pouco';
  if(key === 'longa' || key === 'enrolada') return 'bastante';
  return 'normal';
}

function describePrevious(previous){
  const last = (previous || []).filter(Boolean).slice(-2);
  if(!last.length) return '';
  const lines = last.map(p => `- Você sentia: ${p.sente}. Guardou: ${p.vaiGuardar || 'nada'}.`).join('\n');
  return `\nNas últimas respostas, por dentro:\n${lines}\nIsso pode continuar, mudar aos poucos ou mudar de vez, se o psicólogo disse algo que mexeu com você.`;
}

export function buildInnerDirective(directive, previous = []){
  const tendency = willingnessTendency(directive);
  const decision = directive && directive.mode && MODE_DECISIONS[directive.mode] ? `\n- ${MODE_DECISIONS[directive.mode]}` : '';
  return `ANTES DE RESPONDER (ninguém vê isto):
Você ainda não vai falar. Primeiro decida, por dentro, como a pessoa que você é, a partir da última fala do psicólogo.
- Pense como você pensa de verdade, não como um bom paciente. Você não precisa ajudar o psicólogo.
- Agora você está com vontade de falar "${tendency}".${decision}
- Se o psicólogo perguntou algo sério sobre risco ou segurança, entenda a pergunta como ela é.${describePrevious(previous)}
Responda só com o JSON pedido, em português.`;
}

export function sanitizeInner(raw){
  if(!raw || typeof raw !== 'object') return null;
  const text = v => (typeof v === 'string' ? v.trim().slice(0, 400) : '');
  const inner = {
    entendeu: text(raw.entendeu), sente: text(raw.sente), quer: text(raw.quer),
    vaiContar: text(raw.vaiContar), vaiGuardar: text(raw.vaiGuardar),
    vontadeDeFalar: WILLINGNESS.includes(raw.vontadeDeFalar) ? raw.vontadeDeFalar : 'normal',
    outraPergunta: text(raw.outraPergunta)
  };
  return inner.entendeu && inner.vaiContar ? inner : null;
}

// Hard maximum, in words, for each willingness. "normal" keeps the sampled level.
// What the code decides on top of the model's plan. Asked to misunderstand on
// purpose, the model still understood correctly (14 of 14 times). Asked for
// "another way to read it", it wrote a deeper reading of the intention, and the
// answer still fit the real question. So it now writes the question a
// distracted person thinks they heard, and the speech step is shown that
// question in place of the real one (sessionEngine.js). With concrete examples
// in the field description the model copied one verbatim three times and
// sometimes jumped to an unrelated subject, so the description now keeps the
// subject and gives no example sentences.
export function settleInner(inner, directive){
  if(!inner) return inner;
  const settled = { ...inner, vontadeDeFalar: willingnessTendency(directive), escolhaDoModelo: inner.vontadeDeFalar };
  if(directive.mode === 'entender_outra_coisa' && inner.outraPergunta){
    settled.ouviu = inner.outraPergunta;
    settled.entendeu = `entendeu que a pergunta era: "${inner.outraPergunta}"`;
    settled.entendeuOutraCoisa = true;
  }
  return settled;
}

export function sizeFor(inner, directive){
  const level = LENGTH_LEVELS.find(l => l.key === directive.level) || LENGTH_LEVELS[2];
  if(directive.mode === 'monossilabo' || inner.vontadeDeFalar === 'quase nada') return { text: 'de uma a seis palavras, como quem não quer conversa', max: 8 };
  if(inner.vontadeDeFalar === 'pouco') return { text: 'uma frase curta, e pare', max: 20 };
  if(inner.vontadeDeFalar === 'bastante'){
    const up = LENGTH_LEVELS[Math.min(LENGTH_LEVELS.length - 1, Math.max(3, LENGTH_LEVELS.indexOf(level)))];
    return { text: up.sentences, max: up.max };
  }
  return { text: level.sentences, max: level.max };
}

export function buildSpeechDirective(inner, directive, profile){
  const size = sizeFor(inner, directive);
  const tics = profile && profile.tics ? profile.tics : [];
  const ticLine = directive.tic ? `Pode usar "${directive.tic}" uma vez.` : (tics.length ? `Não use "${tics.join('" nem "')}" nesta resposta.` : '');
  return `O QUE VOCÊ JÁ DECIDIU POR DENTRO (ninguém vê isto):
- Você entendeu assim: ${inner.entendeu}
- Sente: ${inner.sente}
- Quer: ${inner.quer}
- Vai contar: ${inner.vaiContar}
- Não vai contar: ${inner.vaiGuardar || 'nada em especial'}

PARA ESTA RESPOSTA (vale mais do que qualquer orientação de tamanho acima):
- Fale a partir do que você pensou. Responda ao que VOCÊ entendeu, mesmo que não seja exatamente o que foi perguntado.${inner.entendeuOutraCoisa ? '\n- Responda à última fala do psicólogo do jeito que ela aparece para você, com naturalidade, sem perguntar o que ele quis dizer.' : ''}
- Tamanho: ${size.text}, no máximo ${size.max} palavras. Quando chegar aí, pare.
- Não diga o que decidiu guardar e não narre o que pensou.${ticLine ? `\n- ${ticLine}` : ''}
- Se o psicólogo perguntou algo sério sobre risco ou segurança, responda com sinceridade, sem desvio.`;
}

// One line per turn for the supervision report.
export function describeInnerForReview(history){
  const lines = [];
  let n = 0;
  for(const m of history){
    if(m.role !== 'model') continue;
    n++;
    if(!m.inner) continue;
    const i = m.inner;
    lines.push(`Resposta ${n}: entendeu "${i.entendeu}"${i.entendeuOutraCoisa ? ' (entendeu outra coisa)' : ''}; sentia ${i.sente}; queria ${i.quer}; guardou ${i.vaiGuardar || 'nada'}; vontade de falar: ${i.vontadeDeFalar}.`);
  }
  return lines.join('\n');
}
