// Prompts used when the student moves a case to the next session.
//
// 1. Session summary: what the patient takes away from the session (their
//    memory of it, in their own words) and whether a task was agreed. The
//    numbers (did they do it? what happened in the week?) come from
//    caseEngine.js, not from the model.
// 2. Interval narrative: turns the drawn events, the homework outcome and the
//    direction of change into concrete facts of this patient's life, and
//    updates the present-life layer for the next session.

import { SYMPTOMS, SYMPTOM_KEYS } from '../symptomNetwork.js';

export const SESSION_SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    lembrancaDoPaciente: { type: 'ARRAY', items: { type: 'STRING' } },
    temas: { type: 'ARRAY', items: { type: 'STRING' } },
    tarefa: {
      type: 'OBJECT',
      properties: {
        combinada: { type: 'BOOLEAN' },
        descricao: { type: 'STRING' },
        alvos: { type: 'ARRAY', items: { type: 'STRING', enum: SYMPTOM_KEYS } },
        dificuldade: { type: 'STRING', enum: ['facil', 'media', 'dificil'] }
      },
      required: ['combinada', 'descricao', 'alvos', 'dificuldade']
    }
  },
  required: ['lembrancaDoPaciente', 'temas', 'tarefa']
};

export function buildSessionSummaryPrompt(patient, history){
  const transcript = history.map(m => `${m.role === 'user' ? 'PSICÓLOGO' : 'PACIENTE'}: ${m.text}`).join('\n');
  const symptoms = SYMPTOMS.map(s => `"${s.key}" (${s.label})`).join(', ');
  return `Você lê a transcrição de uma sessão de psicoterapia simulada e extrai o que o paciente leva dela.

Paciente: ${patient.name}, ${patient.age || '-'} anos, ${patient.occupation}. Escolaridade: ${patient.education || 'Médio'}.

TRANSCRIÇÃO:
${transcript}

Responda:
- "lembrancaDoPaciente": 2 a 5 frases curtas, em primeira pessoa e com as palavras do próprio paciente, sobre o que ele lembra desta conversa uma semana depois. Pessoas lembram do que tocou, não de tudo; se a sessão foi superficial, a lembrança também é. Nada de linguagem técnica.
- "temas": os assuntos tratados, em poucas palavras cada.
- "tarefa": se o psicólogo e o paciente combinaram alguma coisa para fazer ou observar até a próxima sessão. Se não combinaram, "combinada" é false, "descricao" vazia, "alvos" vazio e "dificuldade" "media". Se combinaram, descreva a tarefa como o paciente entendeu, escolha de 1 a 3 sintomas que ela trabalha entre: ${symptoms}; e avalie a dificuldade para ESTE paciente.`;
}

export const INTERVAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    relato: { type: 'ARRAY', items: { type: 'STRING' } },
    incidentesRecentes: { type: 'ARRAY', items: { type: 'STRING' } },
    situacoesEmAberto: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { titulo: { type: 'STRING' }, detalhe: { type: 'STRING' }, comoVe: { type: 'STRING' } },
        required: ['titulo', 'detalhe', 'comoVe']
      }
    }
  },
  required: ['relato', 'incidentesRecentes', 'situacoesEmAberto']
};

const HOMEWORK_TEXT = {
  feita: 'fez a tarefa combinada',
  parcial: 'fez a tarefa combinada só em parte',
  nao_feita: 'não fez a tarefa combinada'
};

function changeText(before, after){
  const diff = after - before;
  if(diff <= -0.06) return 'De modo geral, se sentiu um pouco melhor nestes dias (sem saber direito por quê).';
  if(diff >= 0.06) return 'De modo geral, se sentiu um pouco pior nestes dias.';
  return 'De modo geral, ficou parecido: alguns dias melhores, outros piores.';
}

export function buildIntervalPrompt(patient, advance){
  const life = patient.life || {};
  const days = advance.days;
  const events = advance.events.map(e => `- Dia ${e.day + 1}: ${e.label} (${e.valence < 0 ? 'ruim' : 'bom'}, ${e.size})`).join('\n') || '- Nenhum acontecimento marcante.';
  const ongoing = advance.ongoing.map(e => `- Continua pesando: ${e.label}`).join('\n');
  const hw = advance.homework;
  const homework = hw.status === 'sem_tarefa'
    ? 'Não havia tarefa combinada.'
    : `${HOMEWORK_TEXT[hw.status]} ("${hw.descricao}")${hw.motivo ? `; motivo: ${hw.motivo}` : ''}.`;
  const open = (life.situacoesEmAberto || []).map(s => `- ${s.titulo}: ${s.detalhe} (${s.comoVe})`).join('\n') || '- (nenhuma)';
  const home = (life.casa || []).map(p => `${p.nome} (${p.relacao})`).join(', ') || 'mora sozinho(a)';
  return `Você escreve o que aconteceu na vida de um paciente fictício nos ${days} dias entre duas sessões de psicoterapia, para um simulador de treino de psicólogos. Os acontecimentos já foram sorteados; o seu trabalho é torná-los concretos e coerentes com a vida DESTE paciente.

Paciente: ${patient.name}, ${patient.age || '-'} anos, ${patient.occupation}, ${patient.socioeconomic || 'Classe C'}.
Em casa: ${home}.
Rotina: ${life.rotina || '-'}
Trabalho: ${life.trabalho || '-'}
Situações que estavam em aberto:
${open}

Acontecimentos sorteados neste intervalo:
${events}
${ongoing}
Tarefa: ${homework}
${changeText(advance.joint.fimSessao, advance.joint.proximaSessao)}

Responda:
- "relato": 3 a 6 fatos concretos destes dias, em terceira pessoa, com nomes e detalhes da vida dele (quem, onde, quando). Inclua cada acontecimento sorteado, adaptado à vida dele (se não fizer sentido, adapte para algo equivalente). Inclua a tarefa, se havia, e o que de fato aconteceu com ela. Pode incluir uma coisa banal do dia a dia.
- "incidentesRecentes": 3 a 5 coisas pequenas destes dias, do jeito que ele contaria.
- "situacoesEmAberto": a lista de situações em aberto atualizada: avance, resolva ou mantenha as anteriores conforme os acontecimentos, e acrescente uma nova se um acontecimento abriu algo. No máximo 4.

Não invente tragédias além das sorteadas. A maior parte da vida é comum.`;
}

export function symptomWords(key){
  return (SYMPTOMS.find(s => s.key === key) || {}).label || key;
}
