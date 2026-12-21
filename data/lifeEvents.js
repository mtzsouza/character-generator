// Life events that can happen between sessions. The engine (caseEngine.js)
// draws them; an LLM call then turns each one into something concrete in the
// patient's own life ("problema no trabalho" becomes the boss, the shift, the
// colleague the patient already has).
//
// Fields:
//   valence    -1 makes things worse, +1 better
//   size       'menor' | 'moderado' | 'maior' (sets the strength of the push)
//   targets    symptoms it pushes (see symptomNetwork.js)
//   days       how long the push lasts
//   weeks      for ongoing situations: how many intervals it keeps weighing
//   weight     relative frequency inside its valence
//   requer     optional: 'trabalho' (skipped for retired, students, unemployed)

export const LIFE_EVENTS = [
  // Worse
  { key: 'discussao_casa', label: 'Discussão com alguém de casa', valence: -1, size: 'menor', targets: ['irritabilidade', 'humor_deprimido', 'culpa'], days: 2, weight: 10 },
  { key: 'pressao_trabalho', label: 'Pressão ou cobrança no trabalho', valence: -1, size: 'menor', targets: ['tensao', 'preocupacao', 'sono'], days: 4, weight: 9, requer: 'trabalho' },
  { key: 'conta_inesperada', label: 'Uma conta ou gasto inesperado', valence: -1, size: 'menor', targets: ['preocupacao', 'catastrofizacao', 'sono'], days: 4, weight: 8 },
  { key: 'doenca_leve', label: 'Ficou doente (gripe, dor, mal-estar) por alguns dias', valence: -1, size: 'menor', targets: ['fadiga', 'sono', 'humor_deprimido'], days: 4, weight: 7 },
  { key: 'desentendimento_amigo', label: 'Desentendimento ou decepção com amigo ou parente', valence: -1, size: 'menor', targets: ['isolamento', 'ruminacao', 'humor_deprimido'], days: 3, weight: 6 },
  { key: 'noites_mal_dormidas', label: 'Várias noites mal dormidas por um motivo de fora', valence: -1, size: 'menor', targets: ['sono', 'fadiga', 'irritabilidade'], days: 4, weight: 6 },
  { key: 'familiar_doente', label: 'Alguém próximo adoeceu ou foi internado', valence: -1, size: 'moderado', targets: ['preocupacao', 'catastrofizacao', 'sono', 'tensao'], days: 7, weight: 4 },
  { key: 'conflito_relacionamento', label: 'Crise no relacionamento amoroso ou familiar', valence: -1, size: 'moderado', targets: ['humor_deprimido', 'culpa', 'ruminacao', 'isolamento'], days: 6, weight: 4 },
  { key: 'problema_financeiro', label: 'Aperto financeiro que não se resolve logo', valence: -1, size: 'moderado', targets: ['preocupacao', 'desesperanca', 'sono'], days: 7, weeks: 3, weight: 3 },
  { key: 'acidente_susto', label: 'Um susto: acidente, assalto ou quase acidente, consigo ou com alguém próximo', valence: -1, size: 'moderado', targets: ['tensao', 'catastrofizacao', 'evitacao', 'sono'], days: 6, weight: 2 },
  { key: 'perda_emprego', label: 'Perda do emprego ou de uma fonte de renda', valence: -1, size: 'maior', targets: ['desesperanca', 'autocritica', 'humor_deprimido', 'preocupacao'], days: 7, weeks: 6, weight: 1, requer: 'trabalho' },
  { key: 'luto', label: 'Morte de alguém próximo', valence: -1, size: 'maior', targets: ['humor_deprimido', 'anedonia', 'sono', 'isolamento', 'culpa'], days: 7, weeks: 5, weight: 1 },
  { key: 'termino', label: 'Término ou separação', valence: -1, size: 'maior', targets: ['humor_deprimido', 'autocritica', 'isolamento', 'ruminacao'], days: 7, weeks: 4, weight: 1 },

  // Better
  { key: 'momento_bom_familia', label: 'Um momento bom com a família ou com quem mora junto', valence: 1, size: 'menor', targets: ['humor_deprimido', 'isolamento'], days: 2, weight: 10 },
  { key: 'atividade_prazerosa', label: 'Voltou a fazer algo de que gosta', valence: 1, size: 'menor', targets: ['anedonia', 'humor_deprimido', 'fadiga'], days: 3, weight: 8 },
  { key: 'reconhecimento', label: 'Recebeu um elogio ou reconhecimento', valence: 1, size: 'menor', targets: ['autocritica', 'desesperanca'], days: 2, weight: 6 },
  { key: 'problema_resolvido', label: 'Um problema prático que preocupava se resolveu', valence: 1, size: 'menor', targets: ['preocupacao', 'catastrofizacao', 'tensao'], days: 3, weight: 7 },
  { key: 'reencontro', label: 'Reencontrou ou falou com alguém querido', valence: 1, size: 'menor', targets: ['isolamento', 'humor_deprimido'], days: 2, weight: 6 },
  { key: 'descanso', label: 'Conseguiu descansar de verdade (folga, feriado, fim de semana tranquilo)', valence: 1, size: 'menor', targets: ['fadiga', 'sono', 'tensao'], days: 3, weight: 6 },
  { key: 'apoio_recebido', label: 'Recebeu ajuda concreta de alguém', valence: 1, size: 'moderado', targets: ['desesperanca', 'isolamento', 'preocupacao'], days: 5, weight: 3 },
  { key: 'conquista', label: 'Uma conquista: aprovação, contratação, promoção, negócio fechado', valence: 1, size: 'moderado', targets: ['autocritica', 'desesperanca', 'humor_deprimido'], days: 6, weight: 2 },
  { key: 'melhora_saude', label: 'Melhora de um problema de saúde ou resultado de exame tranquilizador', valence: 1, size: 'moderado', targets: ['preocupacao', 'catastrofizacao', 'fadiga'], days: 5, weight: 2 },
  { key: 'reconciliacao', label: 'Reconciliação com alguém importante', valence: 1, size: 'moderado', targets: ['culpa', 'ruminacao', 'isolamento', 'humor_deprimido'], days: 6, weight: 2 }
];

// Strength of the push on each target, per day, and the trace an event leaves
// on the thresholds afterwards (sensitisation for bad events, a little
// resilience for good ones).
export const EVENT_SIZES = {
  menor: { input: 0.18, trace: 0.015 },
  moderado: { input: 0.32, trace: 0.04 },
  maior: { input: 0.5, trace: 0.08 }
};
