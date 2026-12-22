// Classifies each psychologist message before the patient answers it.
//
// Two jobs, kept out of the patient prompt on purpose:
//   1. name the intervention and the symptoms it addresses, which drives the
//      hidden symptom network (symptomNetwork.js);
//   2. score the change in rapport. The patient used to score this itself,
//      which mixes the role being played with the judgement of the therapist
//      and tends to be lenient. An outside judge is more consistent.
//
// It runs in parallel with the guardrail, so it adds no waiting time. It fails
// open: if it errors, the turn counts as neutral.

import { INTERVENTIONS, INTERVENTION_KEYS, SYMPTOMS, SYMPTOM_KEYS } from '../symptomNetwork.js';
import { RAPPORT_DELTAS } from './chatPrompt.js';

export const NEUTRAL_CLASSIFICATION = { intervention: 'protocolar', targets: [], rapportDelta: 0 };

export const INTERVENTION_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intervention: { type: 'STRING', enum: INTERVENTION_KEYS },
    targets: { type: 'ARRAY', items: { type: 'STRING', enum: SYMPTOM_KEYS } },
    rapportDelta: { type: 'INTEGER' }
  },
  required: ['intervention', 'targets', 'rapportDelta']
};

const INTERVENTION_GUIDE = {
  validacao_empatica: 'nomeia ou acolhe o sentimento do paciente, legitima a experiência dele',
  escuta_reflexiva: 'devolve com as próprias palavras o que o paciente disse, resume, parafraseia',
  questionamento_socratico: 'pergunta aberta que convida o paciente a examinar um pensamento, evidências, significados ou alternativas',
  reestruturacao_cognitiva: 'ajuda ativamente a construir uma visão alternativa e mais equilibrada de um pensamento',
  psicoeducacao: 'explica como funcionam emoções, ansiedade, o modelo cognitivo ou a terapia',
  exploracao: 'pergunta aberta ou fechada para conhecer fatos, história ou contexto, sem trabalhar um pensamento',
  protocolar: 'cumprimento, logística, combinados, informação neutra, encerramento',
  conselho_prematuro: 'diz o que o paciente deveria fazer antes de entender o problema, autoajuda, "é só você..."',
  invalidacao: 'minimiza ou nega o que o paciente sente ("não é pra tanto", "todo mundo passa por isso"), muda de assunto ignorando o que ele acabou de dizer',
  confronto_hostil: 'acusa, julga, pressiona de forma agressiva ou desqualifica o paciente'
};

function formatRecentTurns(recentTurns){
  if(!Array.isArray(recentTurns) || !recentTurns.length) return '(a conversa ainda não começou)';
  return recentTurns
    .map(turn => `${turn.role === 'user' ? 'PSICÓLOGO' : 'PACIENTE'}: ${turn.text}`)
    .join('\n');
}

export function buildInterventionPrompt(message, recentTurns){
  const kinds = INTERVENTION_KEYS
    .map(key => `- "${key}" (${INTERVENTIONS[key].label}): ${INTERVENTION_GUIDE[key]}`)
    .join('\n');
  const symptoms = SYMPTOMS.map(s => `- "${s.key}": ${s.label}`).join('\n');
  const deltas = Object.values(RAPPORT_DELTAS).map(d => `- ${d}`).join('\n');
  return `Você é um supervisor clínico em Terapia Cognitivo-Comportamental classificando, em tempo real, a fala de um estudante de psicologia numa sessão simulada. Você não responde ao paciente: apenas classifica.

TRECHO RECENTE DA CONVERSA:
${formatRecentTurns(recentTurns)}

FALA DO PSICÓLOGO A CLASSIFICAR:
"""
${message}
"""

1. "intervention": o tipo principal desta fala. Escolha UM:
${kinds}
Se a fala misturar tipos, escolha o que mais pesa para o paciente. Uma pergunta aberta só é socrática se convidar a examinar um pensamento; perguntar fatos é "exploracao".

2. "targets": quais sintomas do paciente esta fala atinge diretamente, com base no que o paciente vem trazendo. Use só as chaves abaixo; lista vazia se a fala não mira nada específico. No máximo 3.
${symptoms}

3. "rapportDelta": quanto esta fala muda a confiança do paciente no psicólogo, considerando o que o paciente acabou de dizer. Use exatamente um destes valores:
${deltas}

Seja rigoroso e consistente: elogio genérico não é validação, e uma pergunta neutra vale 0.`;
}

// Keeps only valid values, so a malformed answer never reaches the network.
export function sanitizeClassification(raw){
  if(!raw || typeof raw !== 'object') return NEUTRAL_CLASSIFICATION;
  const intervention = INTERVENTION_KEYS.includes(raw.intervention) ? raw.intervention : 'protocolar';
  const targets = Array.isArray(raw.targets) ? raw.targets.filter(k => SYMPTOM_KEYS.includes(k)).slice(0, 3) : [];
  const rapportDelta = Number.isFinite(Number(raw.rapportDelta)) ? Number(raw.rapportDelta) : 0;
  return { intervention, targets, rapportDelta };
}
