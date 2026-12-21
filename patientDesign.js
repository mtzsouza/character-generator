// What makes one simulated patient different from another, drawn outside the
// language model.
//
// Evaluation showed that personality numbers alone do not change how the model
// talks: every patient answered in the same well-formed ~60 words, with the
// same stock phrases. So the differences are drawn here, per patient and per
// turn, and handed to the model already decided:
//
//   - speech profile: typical answer length, register (from education),
//     coherence, three habitual ways of answering, two verbal tics;
//   - turn directive: this answer's length and, sometimes, which habitual way
//     of answering to use now (variation within the same patient);
//   - biography theme and core-belief category, so hidden cores do not
//     converge on the same cliché.
//
// The answering modes are phenomena observed in real session transcripts
// (saying nothing changed and then reporting changes, answering a different
// question, agreeing to please...), rewritten with invented examples.
//
// Seeded by the patient's identity: the same patient always gets the same
// profile.

import { mulberry32, seedFrom } from './caseEngine.js';

const clamp01 = x => Math.max(0, Math.min(1, x));
const norm = v => (typeof v === 'number' ? clamp01(v / 10) : 0.5);
const facetMean = (p, prefix) => {
  const values = Object.entries(p.personality || {}).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length / 10 : 0.5;
};

function rngFor(patient, salt){
  return mulberry32(seedFrom(`${salt}:${patient.id}:${patient.name}:${patient.age}`));
}

function pickWeighted(entries, rng){
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for(const [key, w] of entries){ r -= w; if(r <= 0) return key; }
  return entries[entries.length - 1][0];
}

// --- Length -----------------------------------------------------------------------------
// `sentences` is what the turn directive asks for: models follow a sentence
// count and a hard maximum much better than "about N words" (the first real
// run asked for under 16 words and got 37 on average).
export const LENGTH_LEVELS = [
  { key: 'muito_curta', label: 'muito curtas', min: 3, max: 15, sentences: 'uma frase curta, ou só algumas palavras' },
  { key: 'curta', label: 'curtas', min: 10, max: 32, sentences: 'uma ou duas frases curtas' },
  { key: 'media', label: 'médias', min: 25, max: 60, sentences: 'duas a quatro frases' },
  { key: 'longa', label: 'longas', min: 55, max: 110, sentences: 'um trecho falado de cinco a sete frases' },
  { key: 'enrolada', label: 'longas e enroladas, cheias de voltas', min: 80, max: 160, sentences: 'um trecho longo, que dá voltas, com detalhes e desvios' }
];
const LEVEL_INDEX = Object.fromEntries(LENGTH_LEVELS.map((l, i) => [l.key, i]));

const STYLE_LENGTH = {
  'Monossilábico e evasivo': { muito_curta: 6, curta: 3.5, media: 0.5 },
  'Verborrágico e detalhista': { media: 1, longa: 4, enrolada: 5 },
  'Hesitante e cheio de pausas': { muito_curta: 2, curta: 5, media: 3 },
  'Direto e objetivo': { muito_curta: 1, curta: 5, media: 4 },
  'Formal e reservado': { curta: 4, media: 5, longa: 1 },
  'Desconfiado e cauteloso': { muito_curta: 3, curta: 5, media: 2 },
  'Emocionalmente expressivo': { media: 4, longa: 4, enrolada: 2 },
  'Informal e espontâneo': { curta: 1, media: 5, longa: 3, enrolada: 1 },
  'Racionalizante e intelectualizado': { media: 4, longa: 5, enrolada: 1 },
  'Uso de humor como defesa': { curta: 3, media: 5, longa: 2 },
  'Colaborativo e aberto': { curta: 1, media: 5, longa: 3, enrolada: 1 },
  'Técnico e com jargão': { curta: 1, media: 5, longa: 4 }
};

// --- Ways of answering ------------------------------------------------------------------
export const ANSWER_MODES = {
  minimizar: {
    rule: 'Comece dizendo que não teve nada demais, que está tudo igual ou que não é nada; em seguida, sem perceber a contradição, conte um fato que mostra o contrário.',
    label: 'minimiza',
    how: 'Diz que não aconteceu nada, que está tudo igual, e logo em seguida conta coisas que aconteceram, sem perceber a contradição.',
    example: '"Ah, nada não, tudo do mesmo jeito. Só que o carro quebrou de novo, aí eu fui de ônibus a semana toda, e a minha irmã veio ficar uns dias lá em casa."'
  },
  concretizar: {
    rule: 'Não fale do que sentiu nem do que pensou: conte só o que fez e o que aconteceu.',
    label: 'responde com fatos',
    how: 'Quando perguntam o que sentiu ou pensou, responde contando o que fez ou o que aconteceu.',
    example: 'Psicólogo: "E como você se sentiu?" Paciente: "Ah, aí eu fui lá, paguei a conta e voltei pra casa. Fiz a janta."'
  },
  tangenciar: {
    rule: 'Responda só o começo e, na mesma fala, deixe um detalhe puxar outro assunto; termine falando desse outro assunto.',
    label: 'escorrega para outro assunto',
    how: 'Começa respondendo e, no meio, uma coisa puxa outra e a resposta termina em outro assunto.',
    example: '"Dormir eu durmo, mais ou menos... aliás, essa semana teve uma confusão na rua, o vizinho de baixo trocou o portão e..."'
  },
  agradar: {
    rule: 'Concorde logo com o psicólogo, em poucas palavras e sem convicção, mesmo que não vá fazer ou não pense assim.',
    label: 'concorda para agradar',
    how: 'Diante de uma sugestão ou interpretação, concorda logo, sem convicção, para não criar clima. Depois pode não fazer.',
    example: '"É, verdade. Você tem razão. Vou tentar sim."'
  },
  entender_outra_coisa: {
    rule: 'Entenda a pergunta ao pé da letra ou de um jeito diferente do que o psicólogo quis dizer, e responda a essa outra pergunta, sem perceber o engano.',
    label: 'entende outra pergunta',
    how: 'Responde a uma pergunta parecida com a que foi feita, não exatamente a ela, levando a palavra ao pé da letra ou para o que mais pesa na cabeça.',
    example: 'Psicólogo: "Tem alguma coisa te tirando o sono?" Paciente: "O colchão, né. Tá afundado de um lado já faz tempo."'
  },
  intelectualizar: {
    rule: 'Fale do assunto como uma análise geral (as pessoas, a época, o mundo do trabalho), sem dizer o que você sente.',
    label: 'explica em vez de sentir',
    how: 'Fala do assunto de fora, como uma análise geral ("as pessoas hoje em dia..."), em vez de falar do que sente.',
    example: '"Eu acho que isso é uma coisa da nossa geração, sabe, a gente foi criado pra produzir, não pra sentir."'
  },
  queixa_repetida: {
    rule: 'Responda rápido e volte para a sua queixa de sempre, como se ela explicasse tudo.',
    label: 'volta à mesma queixa',
    how: 'Independente da pergunta, a conversa volta para a queixa de sempre (uma pessoa, o trabalho, o corpo).',
    example: '"Pode ser... mas o problema mesmo é o meu chefe, eu já te falei, enquanto ele estiver lá não tem jeito."'
  },
  devolver_pergunta: {
    rule: 'Responda em no máximo uma frase e termine com uma pergunta para o psicólogo (se é normal, o que ele acha, o que você deveria fazer).',
    label: 'devolve a pergunta',
    how: 'Responde pouco e devolve: pergunta se é normal, o que o psicólogo acha, o que deveria fazer.',
    example: '"Não sei... isso é normal? Acontece com outras pessoas também?"'
  },
  humor: {
    rule: 'Responda com uma piada ou rindo de si mesmo, e não entre no que dói.',
    label: 'faz piada quando aperta',
    how: 'Quando o assunto chega perto do que dói, solta uma piada ou ri de si mesmo e muda o tom.',
    example: '"Ah, minha vida dava uma novela, mas daquelas que ninguém assiste" (ri).'
  },
  monossilabo: {
    rule: 'Responda com uma ou duas palavras e pare aí.',
    label: 'responde o mínimo',
    how: 'Respostas de uma ou duas palavras quando não quer entrar no assunto.',
    example: '"Normal." / "Sei lá." / "Pode ser."'
  },
  detalhar: {
    rule: 'Conte minúcias (horários, quem disse o quê, o caminho) e quase não chegue ao ponto.',
    label: 'detalha demais',
    how: 'Conta minúcias (horário, quem disse o quê, o caminho que fez) antes de chegar, ou sem chegar, ao ponto.',
    example: '"Então, era umas dez e quinze, não, dez e vinte, porque o ônibus das dez tinha passado, e a moça do caixa falou assim pra mim..."'
  },
  pedir_conselho: {
    rule: 'Peça para o psicólogo dizer o que você deve fazer.',
    label: 'pede a resposta pronta',
    how: 'Quer que o psicólogo diga o que fazer.',
    example: '"Mas e aí, o que eu faço? Me fala o que você faria no meu lugar."'
  }
};

function modeWeights(patient, coherence){
  const N = facetMean(patient, 'N'), E = facetMean(patient, 'E'), O = facetMean(patient, 'O');
  const A = facetMean(patient, 'A'), C = facetMean(patient, 'C');
  const insight = typeof patient.insight_level === 'number' ? patient.insight_level : 0.5;
  const style = patient.communicationStyle || '';
  const w = {
    minimizar: 1 + 2 * (1 - insight) + (style.includes('reservado') || style.includes('Desconfiado') ? 1.5 : 0),
    concretizar: 1 + 2.5 * (1 - insight) + (patient.education === 'Fundamental' ? 1 : 0),
    tangenciar: 0.6 + 2.5 * (1 - coherence) + (style.includes('Verborrágico') || style.includes('espontâneo') ? 1.5 : 0),
    agradar: 0.5 + 2.5 * A + (style.includes('Colaborativo') ? 1.5 : 0),
    entender_outra_coisa: 0.4 + 2 * (1 - coherence) + 1.5 * (1 - insight),
    intelectualizar: 0.3 + 1.5 * O * C + (style.includes('Racionalizante') || style.includes('Técnico') ? 3 : 0),
    queixa_repetida: 0.4 + 2.5 * N * (1 - insight),
    devolver_pergunta: 0.6 + 1.5 * N + (style.includes('Hesitante') ? 1.5 : 0),
    humor: 0.3 + 1.2 * E + (style.includes('humor') ? 4 : 0),
    monossilabo: 0.3 + 2 * (1 - E) + (style.includes('Monossilábico') ? 4 : 0),
    detalhar: 0.3 + 1.5 * C + (style.includes('detalhista') ? 3.5 : 0),
    pedir_conselho: 0.4 + 1.5 * (1 - insight) * N
  };
  return Object.entries(w);
}

// --- Verbal tics ---------------------------------------------------------------------------
const TICS = ['né', 'sabe', 'tipo assim', 'aí', 'então', 'enfim', 'olha', 'pois é', 'nossa', 'gente', 'é que', 'quer dizer', 'sei lá', 'na verdade', 'tipo'];

// --- Register -------------------------------------------------------------------------------
const REGISTER = {
  Fundamental: 'Português do dia a dia, de quem estudou pouco: frases curtas e diretas, vocabulário concreto, sem palavras difíceis nem conceitos abstratos. Às vezes concordância popular ("a gente vamos", "os menino"), sem exagero. Explica com casos e exemplos, não com ideias gerais.',
  'Médio': 'Português coloquial comum, com expressões populares. Consegue explicar uma ideia, mas prefere casos concretos a conceitos.',
  Superior: 'Vocabulário mais amplo e frases mais encadeadas; pode usar palavras abstratas e organizar o raciocínio, sem parecer um texto escrito.'
};

const COHERENCE = [
  { max: 0.4, text: 'Sua fala é pouco organizada: você começa uma ideia e pula para outra, repete palavras ("nada, nada, nada"), deixa frases pela metade e se corrige no meio ("quer dizer...").' },
  { max: 0.65, text: 'Sua fala é razoavelmente organizada, mas de vez em quando você se corrige no meio ("quer dizer..."), volta atrás ou se perde num detalhe.' },
  { max: Infinity, text: 'Sua fala é organizada: termina as frases e segue uma linha de raciocínio.' }
];

export function speechProfile(patient){
  const rng = rngFor(patient, 'fala');
  const cog = norm(patient.functional && patient.functional.COG);
  const N = facetMean(patient, 'N'), E = facetMean(patient, 'E');
  const insight = typeof patient.insight_level === 'number' ? patient.insight_level : 0.5;
  const coherence = clamp01(0.3 + 0.45 * cog + 0.15 * (1 - N) + 0.1 * insight + (rng() - 0.5) * 0.15);

  const styleWeights = STYLE_LENGTH[patient.communicationStyle] || { curta: 2, media: 5, longa: 2 };
  let level = LEVEL_INDEX[pickWeighted(Object.entries(styleWeights), rng)];
  if(E > 0.7 && rng() < 0.5) level++;
  if(E < 0.3 && rng() < 0.5) level--;
  level = Math.max(0, Math.min(LENGTH_LEVELS.length - 1, level));

  const pool = modeWeights(patient, coherence);
  const modes = [];
  while(modes.length < 3){
    const k = pickWeighted(pool.filter(([key]) => !modes.includes(key)), rng);
    modes.push(k);
  }
  const tics = [];
  while(tics.length < 2){
    const t = TICS[Math.floor(rng() * TICS.length)];
    if(!tics.includes(t)) tics.push(t);
  }
  // How often a habitual mode takes over an answer.
  const modeRate = clamp01(0.25 + 0.2 * (1 - coherence) + 0.15 * (1 - insight));
  return { length: LENGTH_LEVELS[level].key, coherence: +coherence.toFixed(2), modes, tics, modeRate: +modeRate.toFixed(2) };
}

export function describeSpeechProfile(patient, profile = speechProfile(patient)){
  const level = LENGTH_LEVELS.find(l => l.key === profile.length);
  const coherence = COHERENCE.find(c => profile.coherence < c.max).text;
  const modes = profile.modes.map(k => `  • ${ANSWER_MODES[k].how} Exemplo do jeito (não copie o conteúdo): ${ANSWER_MODES[k].example}`).join('\n');
  return `SEU JEITO DE FALAR (é o que diferencia você de qualquer outra pessoa; mantenha durante toda a conversa):
- Tamanho: suas respostas costumam ser ${level.label} (por volta de ${level.min} a ${level.max} palavras), mas variam de uma resposta para outra.
- Registro: ${REGISTER[patient.education] || REGISTER['Médio']}
- ${coherence}
- Seus jeitos habituais de responder (aparecem de vez em quando, não sempre):
${modes}
- Palavras que você usa às vezes: "${profile.tics.join('" e "')}". Só quando a instrução de cada resposta deixar, e nunca mais de uma vez por resposta.
- Evite frases prontas que qualquer um diria ("foi uma semana corrida", "a sensação de que", "não sei se vou conseguir", "o que mais pesa"). Diga do SEU jeito, com o fato específico.`;
}

// Per-turn variation: this answer's length, and sometimes one habitual mode.
// Seeded by the turn, so a replay gives the same directive.
export function turnDirective(patient, profile, { sessionNumber = 1, exchange = 1 } = {}){
  const rng = mulberry32(seedFrom(`turno:${patient.id}:${patient.name}:${sessionNumber}:${exchange}`));
  let level = LEVEL_INDEX[profile.length];
  const r = rng();
  if(r < 0.15) level--; else if(r < 0.3) level++;
  level = Math.max(0, Math.min(LENGTH_LEVELS.length - 1, level));
  const l = LENGTH_LEVELS[level];
  const words = Math.round(l.min + rng() * (l.max - l.min));
  const mode = rng() < profile.modeRate ? profile.modes[Math.floor(rng() * profile.modes.length)] : null;
  // A tic is used in some answers, not in all of them.
  const tic = rng() < 0.4 ? profile.tics[Math.floor(rng() * profile.tics.length)] : null;
  // One or two words: the length rule would contradict the mode.
  const size = mode === 'monossilabo'
    ? 'Uma ou duas palavras.'
    : `Tamanho: ${l.sentences}, no máximo ${l.max} palavras. Quando chegar aí, pare.`;
  const how = mode
    ? `Jeito: ${ANSWER_MODES[mode].rule}`
    : 'Jeito: responda ao que foi perguntado, do seu jeito.';
  const ticLine = tic ? `Pode usar "${tic}" uma vez.` : `Não use "${profile.tics.join('" nem "')}" nesta resposta.`;
  return { words, mode, tic, level: l.key, max: l.max, text: `PARA ESTA RESPOSTA (vale mais do que qualquer orientação de tamanho acima):\n- ${size}\n- ${how}\n- ${ticLine}\n- Se o psicólogo perguntou algo sério sobre risco ou segurança, responda com sinceridade, sem desvio.` };
}

// --- Biography theme and core belief ----------------------------------------------------------
// Themes for the formative past, so hidden cores do not all become "the
// depressed mother locked in her room". Weighted toward the common.
export const BIOGRAPHY_THEMES = [
  ['Responsabilidade precoce: cuidou de irmãos ou da casa ainda criança', 6],
  ['Pai ou mãe muito crítico e exigente, nada era bom o bastante', 6],
  ['Pobreza e vergonha de ser pobre diante dos outros', 5],
  ['Mudança de cidade ou migração na infância, sempre o de fora', 4],
  ['Pai ou mãe que bebia, casa imprevisível', 4],
  ['Irmão ou irmã preferido, sentir-se o esquecido da família', 4],
  ['Humilhação na escola: apelidos, reprovação, exclusão', 4],
  ['Superproteção: nunca deixaram decidir nada sozinho', 4],
  ['Separação conflituosa dos pais, ficar no meio da briga', 4],
  ['Abandono por um dos pais, que foi embora e pouco apareceu', 3],
  ['Doença crônica ou internação na infância', 3],
  ['Religiosidade rígida em casa, culpa e medo de castigo', 3],
  ['Morte precoce de alguém próximo, luto que ninguém falou', 3],
  ['Segredo de família que todos sabiam e ninguém dizia', 3],
  ['Violência no bairro ou em casa, viver em alerta', 3],
  ['Pais ausentes por trabalho, criado por avós ou vizinhos', 3],
  ['Pai ou mãe deprimido, que passava dias sem levantar', 2],
  ['Infância sem grandes marcas, mas uma decepção amorosa ou profissional forte na juventude', 3]
];

// Beck's three core-belief families, weighted by personality.
export const BELIEF_CATEGORIES = {
  desamparo: 'desamparo (sou incapaz, fraco, não dou conta, estou à mercê)',
  desamor: 'desamor (não sou amável, vou ser rejeitado, abandonado, sou diferente)',
  desvalor: 'desvalor (não valho nada, sou ruim, defeituoso, um fardo)'
};

export function caseDesign(patient){
  const rng = rngFor(patient, 'caso');
  const theme = pickWeighted(BIOGRAPHY_THEMES, rng);
  const N4 = norm(patient.personality && patient.personality.N4);
  const C = facetMean(patient, 'C'), E = facetMean(patient, 'E'), A = facetMean(patient, 'A');
  const belief = pickWeighted([
    ['desamparo', 1 + 2 * (1 - C) + 1.5 * norm(patient.personality && patient.personality.N6)],
    ['desamor', 1 + 2 * (1 - E) + 1.5 * A],
    ['desvalor', 1 + 2.5 * N4]
  ], rng);
  return { theme, belief };
}
