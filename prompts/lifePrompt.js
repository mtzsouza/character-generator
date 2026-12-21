// Present-life layer of the patient: who lives in the house, the real week,
// work, money, health habits, open situations and small recent incidents, plus
// the patient's own (lay) theory of what is wrong.
//
// Why it exists: before it, all a patient "had" was a list of biographical
// stories, so the model answered everything with the past. Real patients talk
// mostly about this week, and explain their suffering with present, external
// or bodily causes ("é cansaço", "é o coração", "é falta de vontade").
//
// `conceituacao` is the hidden cognitive conceptualisation (Beck): a core
// belief formed in the past, the rules and protective strategies that carry
// it into the present, typical automatic thoughts and where it shows today.
// The patient lives it without naming it; supervision uses it as answer key
// for the student's diagram.
//
// `pontoCego` is what the patient does not see about themselves. It is answer
// key for supervision and never reaches the patient prompt.

import { caseDesign, BELIEF_CATEGORIES } from '../patientDesign.js';

export const LIFE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    casa: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          nome: { type: 'STRING' },
          relacao: { type: 'STRING' },
          idade: { type: 'INTEGER' },
          comoEsta: { type: 'STRING' }
        },
        required: ['nome', 'relacao', 'comoEsta']
      }
    },
    pessoasForaDeCasa: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { nome: { type: 'STRING' }, relacao: { type: 'STRING' }, comoEsta: { type: 'STRING' } },
        required: ['nome', 'relacao', 'comoEsta']
      }
    },
    rotina: { type: 'STRING' },
    trabalho: { type: 'STRING' },
    dinheiro: { type: 'STRING' },
    saude: { type: 'STRING' },
    situacoesEmAberto: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { titulo: { type: 'STRING' }, detalhe: { type: 'STRING' }, comoVe: { type: 'STRING' } },
        required: ['titulo', 'detalhe', 'comoVe']
      }
    },
    incidentesRecentes: { type: 'ARRAY', items: { type: 'STRING' } },
    teoriaLeiga: { type: 'STRING' },
    motivoDaBusca: { type: 'STRING' },
    expectativa: { type: 'STRING' },
    assuntosQueEvita: { type: 'ARRAY', items: { type: 'STRING' } },
    pontoCego: { type: 'STRING' },
    conceituacao: {
      type: 'OBJECT',
      properties: {
        crencaCentral: { type: 'STRING' },
        origem: { type: 'STRING' },
        regras: { type: 'ARRAY', items: { type: 'STRING' } },
        estrategias: { type: 'ARRAY', items: { type: 'STRING' } },
        pensamentosAutomaticos: { type: 'ARRAY', items: { type: 'STRING' } },
        comoApareceHoje: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['crencaCentral', 'origem', 'regras', 'estrategias', 'pensamentosAutomaticos', 'comoApareceHoje']
    }
  },
  required: ['conceituacao', 'casa', 'rotina', 'trabalho', 'dinheiro', 'saude', 'situacoesEmAberto', 'incidentesRecentes', 'teoriaLeiga', 'motivoDaBusca', 'expectativa', 'assuntosQueEvita', 'pontoCego']
};

function storyDigest(stories){
  if(!Array.isArray(stories) || !stories.length) return '(nenhuma)';
  return stories.map(s => `- [${s.category}] ${s.title}: ${s.summary}`).join('\n');
}

export function buildLifePrompt(patient){
  const design = caseDesign(patient);
  const insight = typeof patient.insight_level === 'number' ? patient.insight_level : 0.5;
  const theoryHint = insight < 0.35
    ? 'Insight baixo: a explicação dele é concreta e de fora para dentro (o corpo, o trabalho, o cansaço, uma pessoa, falta de força de vontade, "é o jeito que a vida é"). Ele não liga o que sente ao próprio jeito de ser nem à infância.'
    : insight < 0.65
      ? 'Insight médio: ele percebe que "sempre acontece com ele" em algumas situações, mas a explicação continua sendo do presente ou de fora, e às vezes está errada.'
      : 'Insight alto: ele consegue enxergar algum padrão próprio, mas a explicação continua parcial, e ainda assim ele fala dela com palavras comuns, não de psicologia.';
  return `Você cria a VIDA ATUAL de um personagem fictício para um simulador de treino de psicólogos. Não é a biografia: é o presente concreto, como está a vida dele HOJE, do jeito que um psicólogo vai ouvir ao longo das sessões.

Perfil:
- Nome: ${patient.name}, ${patient.age || '-'} anos, ${patient.gender}
- Escolaridade: ${patient.education || 'Médio'}; nível socioeconômico: ${patient.socioeconomic || 'Classe C'}
- Ocupação: ${patient.occupation}; hobby: ${patient.hobby}
- Região que colore a fala: ${patient.communicationRegion || 'Neutro'}
- Saúde física: ${patient.physicalHealth}
- Histórico familiar de psicopatologia: ${patient.hereditaryPsychopathologyTendencies}
- Como chegou à consulta: ${patient.reasonForFirstVisit}
- Personalidade (Big Five, 0-10): ${patient.personalitySummary}
- Funcionalidade por área (0-10): ${patient.functionalSummary}

Biografia já criada (a vida atual precisa ser coerente com ela, sem repeti-la):
${storyDigest(patient.stories)}

Crie, em português do Brasil, com detalhes específicos e verossímeis para a classe social, a escolaridade, a idade e a região:
- "casa": quem mora com ele, com nome, relação, idade quando fizer sentido e como está a relação agora (uma frase). Lista vazia se mora sozinho.
- "pessoasForaDeCasa": até 3 pessoas importantes que não moram com ele.
- "rotina": um dia comum com horários (acordar, trabalho, refeições, quem leva quem, telas, hora de dormir) e como é o fim de semana.
- "trabalho": a situação atual de trabalho ou estudo, com um detalhe concreto (chefe, turno, meta, colega).
- "dinheiro": como está, concretamente (uma conta, uma dívida, um aperto, uma folga).
- "saude": remédios em uso, consultas feitas ou adiadas, sono, café, cigarro, álcool, exercício, comida. Coerente com a saúde física informada.
- "situacoesEmAberto": 3 ou 4 situações em curso, sem desfecho, que podem render conversa nas próximas semanas. Varie as áreas. Em "comoVe", diga como ELE vê a situação.
- "incidentesRecentes": 4 ou 5 coisas pequenas das últimas duas semanas, algumas banais (queimou a mão, o carro deu problema, um aniversário, uma briga boba, um programa de TV).
- "teoriaLeiga": o que ele acha que tem e por quê, em uma ou duas frases, como ele falaria. ${theoryHint} Só em poucos casos a explicação dele vem da infância.
- "motivoDaBusca": como ele chegou até aqui, nas palavras dele.
- "expectativa": o que ele espera da terapia (pode ser vago, irrealista, ou "não sei").
- "assuntosQueEvita": 1 a 3 assuntos que ele desvia quando chegam perto.
- "pontoCego": o que está acontecendo com ele e que ele NÃO percebe, coerente com a personalidade, a funcionalidade e a biografia. É o gabarito do supervisor, nunca dito pelo paciente.
- "conceituacao": a conceituação cognitiva (modelo de Beck) desta pessoa, que liga a biografia à vida atual. Tema formativo sorteado: "${design.theme}". Família da crença central: ${BELIEF_CATEGORIES[design.belief]}.
  • "crencaCentral": a crença sobre si (pode incluir os outros ou o mundo), em primeira pessoa e palavras simples (ex.: "eu não dou conta sozinha").
  • "origem": as experiências concretas da biografia que a formaram, em 2 ou 3 frases.
  • "regras": 2 ou 3 regras ou pressupostos que protegem da crença ("se eu..., então..."; "eu tenho que...").
  • "estrategias": 2 ou 3 comportamentos que a pessoa usa para se proteger e acha que são só o jeito dela.
  • "pensamentosAutomaticos": 3 pensamentos que passam pela cabeça na hora, como ela pensaria, quando a crença é ativada.
  • "comoApareceHoje": 2 ou 3 situações da vida atual (das que você criou acima) em que esse padrão aparece.
  O passado não explica tudo: a conceituação convive com causas do presente (trabalho, corpo, dinheiro, pessoas) que também pesam.

Funcionalidade baixa numa área precisa aparecer na vida (ex.: relações baixas, pouca gente por perto; autocuidado baixo, sono e comida desorganizados). Evite clichês de novela e tragédias em série: a maior parte da vida é comum.`;
}

// What the patient knows about their own life, for the patient prompt.
// `pontoCego` is left out on purpose.
export function formatLifeForPatient(life){
  if(!life || typeof life !== 'object') return '';
  const people = list => (Array.isArray(list) && list.length
    ? list.map(p => `${p.nome} (${p.relacao}${p.idade ? `, ${p.idade} anos` : ''}): ${p.comoEsta}`).join('; ')
    : '');
  const lines = [];
  lines.push(`- Em casa: ${people(life.casa) || 'mora sozinho(a)'}`);
  if(people(life.pessoasForaDeCasa)) lines.push(`- Pessoas importantes fora de casa: ${people(life.pessoasForaDeCasa)}`);
  if(life.rotina) lines.push(`- Sua rotina: ${life.rotina}`);
  if(life.trabalho) lines.push(`- Trabalho/estudo: ${life.trabalho}`);
  if(life.dinheiro) lines.push(`- Dinheiro: ${life.dinheiro}`);
  if(life.saude) lines.push(`- Saúde e hábitos: ${life.saude}`);
  if(Array.isArray(life.situacoesEmAberto) && life.situacoesEmAberto.length){
    lines.push(`- Situações em aberto agora:\n${life.situacoesEmAberto.map(s => `  • ${s.titulo}: ${s.detalhe} (como você vê: ${s.comoVe})`).join('\n')}`);
  }
  if(Array.isArray(life.incidentesRecentes) && life.incidentesRecentes.length){
    lines.push(`- Coisas pequenas que aconteceram nestes dias: ${life.incidentesRecentes.join('; ')}`);
  }
  return lines.join('\n');
}
