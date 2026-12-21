// Hidden symptom network for the simulated patient.
//
// Based on the network theory of psychopathology (Borsboom, 2017): symptoms are
// not effects of a hidden disorder but cause each other, and a disorder is a
// stable, self-sustaining state of that causal network. The dynamics follow
// the continuous form of Cramer et al. (2016, "Major depression as a complex
// dynamic system"): each symptom is pushed by its active neighbours through a
// logistic function, its threshold is lowered by the person's vulnerability,
// and Neuroticism strengthens the connections between symptoms.
//
// Lee et al. (2025, "Emergence of psychopathological computations in LLMs")
// describe three properties that this module reproduces explicitly instead of
// hoping the language model shows them:
//   1. spread       - activating one symptom activates its neighbours over turns;
//   2. persistence  - once a cycle is active it sustains itself without input;
//   3. resistance   - with several symptoms jointly active, a therapeutic input
//                     only partially suppresses them.
//
// Pure logic: no DOM, no fetch. Runs in the browser and in Node (tests/).

// --- Nodes -------------------------------------------------------------------
// `felt` is how the patient experiences the symptom, in lay words, and is what
// reaches the patient prompt. `label` is the clinical name, used only in the
// supervision report.
export const SYMPTOMS = [
  { key: 'humor_deprimido', label: 'Humor deprimido', cluster: 'depressivo',
    felt: 'uma tristeza de fundo, um peso que não sai' },
  { key: 'anedonia', label: 'Anedonia', cluster: 'depressivo',
    felt: 'as coisas que antes davam prazer perderam a graça' },
  { key: 'culpa', label: 'Culpa', cluster: 'depressivo',
    felt: 'a sensação de ter feito algo errado, de estar devendo' },
  { key: 'desesperanca', label: 'Desesperança', cluster: 'depressivo',
    felt: 'a impressão de que nada vai mudar, de que não adianta' },
  { key: 'autocritica', label: 'Autocrítica / baixa autoestima', cluster: 'depressivo',
    felt: 'uma voz dura consigo mesmo, a sensação de não ser bom o bastante' },
  { key: 'fadiga', label: 'Fadiga', cluster: 'depressivo',
    felt: 'cansaço, falta de energia até para coisas simples' },
  { key: 'isolamento', label: 'Retraimento social', cluster: 'depressivo',
    felt: 'vontade de ficar sozinho, de não procurar ninguém' },
  { key: 'preocupacao', label: 'Preocupação excessiva', cluster: 'ansioso',
    felt: 'a cabeça não para de antecipar problemas' },
  { key: 'tensao', label: 'Tensão / ativação', cluster: 'ansioso',
    felt: 'o corpo tenso, inquieto, em alerta' },
  { key: 'catastrofizacao', label: 'Catastrofização', cluster: 'ansioso',
    felt: 'a mente vai direto para o pior cenário' },
  { key: 'evitacao', label: 'Evitação', cluster: 'ansioso',
    felt: 'vontade de fugir ou adiar o que dá medo ou desconforto' },
  { key: 'ruminacao', label: 'Ruminação', cluster: 'ponte',
    felt: 'ficar remoendo as mesmas coisas sem chegar a lugar nenhum' },
  { key: 'sono', label: 'Alteração do sono', cluster: 'ponte',
    felt: 'dormir mal, acordar cansado' },
  { key: 'irritabilidade', label: 'Irritabilidade', cluster: 'externalizante',
    felt: 'pavio curto, irritação fácil' },
  { key: 'impulsividade', label: 'Impulsividade', cluster: 'externalizante',
    felt: 'agir no impulso e se arrepender depois' }
];

export const SYMPTOM_KEYS = SYMPTOMS.map(s => s.key);
const SYMPTOM_BY_KEY = Object.fromEntries(SYMPTOMS.map(s => [s.key, s]));

// --- Vulnerability -------------------------------------------------------------
// How prone each symptom is, from Big Five facets (0-10) and WHODAS-style
// functionality domains (0-10). Terms written as [source, weight, invert].
// Weights in each row sum to 1, so vulnerability stays in 0-1.
const VULNERABILITY_SOURCES = {
  humor_deprimido: [['N3', 0.6], ['E6', 0.4, true]],
  anedonia:        [['E6', 0.5, true], ['N3', 0.3], ['E4', 0.2, true]],
  culpa:           [['N3', 0.5], ['N4', 0.3], ['C3', 0.2]],
  desesperanca:    [['N3', 0.5], ['C1', 0.3, true], ['LIFE', 0.2, true]],
  autocritica:     [['N4', 0.5], ['C1', 0.5, true]],
  fadiga:          [['E4', 0.4, true], ['SELF', 0.3, true], ['LIFE', 0.3, true]],
  isolamento:      [['E2', 0.35, true], ['REL', 0.35, true], ['SOC', 0.3, true]],
  preocupacao:     [['N1', 0.7], ['N6', 0.3]],
  tensao:          [['N1', 0.5], ['N6', 0.5]],
  catastrofizacao: [['N1', 0.6], ['N6', 0.4]],
  evitacao:        [['N4', 0.4], ['E5', 0.3, true], ['SOC', 0.3, true]],
  ruminacao:       [['N3', 0.4], ['N1', 0.4], ['O3', 0.2]],
  sono:            [['N1', 0.4], ['N3', 0.4], ['SELF', 0.2, true]],
  irritabilidade:  [['N2', 0.6], ['A4', 0.4, true]],
  impulsividade:   [['N5', 0.6], ['C6', 0.4, true]]
};

// Family history raises vulnerability of the symptoms most associated with it.
// It is a risk, not a diagnosis, so the boost is modest.
const FAMILY_HISTORY_BOOST = 0.15;
const FAMILY_HISTORY_TARGETS = {
  'Transtornos depressivos': ['humor_deprimido', 'anedonia', 'culpa', 'desesperanca', 'autocritica', 'fadiga'],
  'Transtornos de ansiedade': ['preocupacao', 'tensao', 'catastrofizacao', 'evitacao', 'sono'],
  'Transtorno bipolar': ['humor_deprimido', 'sono', 'irritabilidade', 'impulsividade'],
  'Transtornos do espectro da esquizofrenia': ['isolamento', 'evitacao', 'preocupacao'],
  'Transtorno obsessivo-compulsivo': ['preocupacao', 'ruminacao', 'tensao', 'culpa'],
  'Transtorno de déficit de atenção/hiperatividade': ['impulsividade', 'irritabilidade', 'autocritica'],
  'Condição do espectro autista': ['isolamento', 'tensao', 'evitacao'],
  'Transtornos por uso de substâncias': ['impulsividade', 'culpa', 'humor_deprimido', 'sono'],
  'Transtornos alimentares': ['autocritica', 'culpa', 'impulsividade', 'evitacao'],
  'Transtornos relacionados a trauma': ['tensao', 'evitacao', 'sono', 'irritabilidade', 'isolamento'],
  'Transtornos de personalidade': ['irritabilidade', 'impulsividade', 'autocritica', 'isolamento']
};

// --- Edges -----------------------------------------------------------------------
// Directed causal links (lag-1): [from, to, weight]. Two dense communities
// (depressive, anxious) joined by bridge symptoms (ruminação, sono), in line
// with the published depression/anxiety symptom networks.
export const EDGES = [
  ['humor_deprimido', 'anedonia', 0.5], ['humor_deprimido', 'desesperanca', 0.45],
  ['humor_deprimido', 'culpa', 0.3], ['humor_deprimido', 'fadiga', 0.35],
  ['humor_deprimido', 'isolamento', 0.3], ['humor_deprimido', 'ruminacao', 0.35],
  ['anedonia', 'isolamento', 0.4], ['anedonia', 'humor_deprimido', 0.35], ['anedonia', 'fadiga', 0.25],
  ['culpa', 'autocritica', 0.45], ['culpa', 'humor_deprimido', 0.35], ['culpa', 'ruminacao', 0.3],
  ['autocritica', 'culpa', 0.3], ['autocritica', 'humor_deprimido', 0.3],
  ['autocritica', 'evitacao', 0.3], ['autocritica', 'desesperanca', 0.3],
  ['desesperanca', 'humor_deprimido', 0.4], ['desesperanca', 'anedonia', 0.25], ['desesperanca', 'isolamento', 0.2],
  ['fadiga', 'anedonia', 0.3], ['fadiga', 'humor_deprimido', 0.25], ['fadiga', 'isolamento', 0.2],
  ['isolamento', 'humor_deprimido', 0.35], ['isolamento', 'ruminacao', 0.25],
  ['ruminacao', 'humor_deprimido', 0.3], ['ruminacao', 'preocupacao', 0.3], ['ruminacao', 'sono', 0.35],
  ['ruminacao', 'culpa', 0.2], ['ruminacao', 'catastrofizacao', 0.25],
  ['sono', 'fadiga', 0.45], ['sono', 'irritabilidade', 0.3], ['sono', 'humor_deprimido', 0.2], ['sono', 'tensao', 0.2],
  ['preocupacao', 'tensao', 0.45], ['preocupacao', 'catastrofizacao', 0.35],
  ['preocupacao', 'sono', 0.3], ['preocupacao', 'ruminacao', 0.3],
  ['tensao', 'preocupacao', 0.3], ['tensao', 'irritabilidade', 0.3], ['tensao', 'sono', 0.25],
  ['catastrofizacao', 'preocupacao', 0.4], ['catastrofizacao', 'evitacao', 0.45], ['catastrofizacao', 'desesperanca', 0.2],
  ['evitacao', 'isolamento', 0.3], ['evitacao', 'preocupacao', 0.25], ['evitacao', 'autocritica', 0.2],
  ['irritabilidade', 'isolamento', 0.2], ['irritabilidade', 'impulsividade', 0.25],
  ['irritabilidade', 'culpa', 0.2], ['irritabilidade', 'tensao', 0.2],
  ['impulsividade', 'culpa', 0.3], ['impulsividade', 'irritabilidade', 0.2]
];

const INCOMING = Object.fromEntries(SYMPTOM_KEYS.map(k => [k, []]));
EDGES.forEach(([from, to, w]) => INCOMING[to].push([from, w]));

// --- Dynamics parameters -----------------------------------------------------------
export const PARAMS = {
  gain: 3,                 // steepness of the logistic response
  thresholdBase: 0.9,      // threshold of a symptom with zero vulnerability
  thresholdSlope: 0.8,     // how much vulnerability lowers the threshold
  connectivityBase: 0.3,   // network connectivity at Neuroticism 0
  connectivitySlope: 0.4,  // added connectivity at Neuroticism 10
  inertia: 0.5,            // share of the previous activation kept each turn
  resistance: 0.9,         // how much joint activation dampens therapeutic input
  plasticity: 0.15,        // share of each input that durably shifts the threshold
  maxShift: 0.3,           // cap on that durable shift within one session
  maxLearned: 0.45,        // cap on what accumulates across sessions
  warmupSteps: 30          // steps run without input to find the starting state
};

const clamp01 = x => Math.max(0, Math.min(1, x));
const sigmoid = x => 1 / (1 + Math.exp(-x));

function sourceValue(source, personality, functional){
  const raw = source in (functional || {}) ? functional[source] : personality?.[source];
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp01(raw / 10) : 0.5;
}

export function computeVulnerability(personality, functional, familyHistory){
  const boosted = new Set(FAMILY_HISTORY_TARGETS[familyHistory] || []);
  return Object.fromEntries(SYMPTOM_KEYS.map(key => {
    const v = VULNERABILITY_SOURCES[key].reduce((sum, [source, weight, invert]) => {
      const value = sourceValue(source, personality, functional);
      return sum + weight * (invert ? 1 - value : value);
    }, 0);
    return [key, clamp01(v + (boosted.has(key) ? FAMILY_HISTORY_BOOST : 0))];
  }));
}

function neuroticismOf(personality){
  const facets = ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'].map(k => personality?.[k]).filter(v => typeof v === 'number');
  return facets.length ? facets.reduce((a, b) => a + b, 0) / facets.length : 5;
}

// One lag-1 update. `inputs` maps symptom key -> exogenous input (negative =
// therapeutic, positive = aggravating). `shift` holds the durable threshold
// shifts accumulated so far in the session; `learned` what was carried over
// from earlier sessions (see caseEngine.js). Returns new activations.
export function step(network, activations, inputs = {}, shift = {}, learned = {}){
  const { thresholds, connectivity } = network;
  return Object.fromEntries(SYMPTOM_KEYS.map(key => {
    const drive = INCOMING[key].reduce((sum, [from, w]) => sum + w * activations[from], 0);
    const threshold = thresholds[key] + (shift[key] || 0) + (learned[key] || 0);
    const target = sigmoid(PARAMS.gain * (connectivity * drive + (inputs[key] || 0) - threshold));
    const next = PARAMS.inertia * activations[key] + (1 - PARAMS.inertia) * target;
    return [key, +clamp01(next).toFixed(4)];
  }));
}

// Without this, any perturbation fades back to the starting state within a few
// turns. Part of each input is kept as a shift of the symptom's threshold, so an
// invalidation leaves a mark and consistent good work accumulates.
export function updateShift(shift = {}, inputs = {}){
  const next = { ...shift };
  Object.entries(inputs).forEach(([key, value]) => {
    const moved = (next[key] || 0) - PARAMS.plasticity * value;
    next[key] = +Math.max(-PARAMS.maxShift, Math.min(PARAMS.maxShift, moved)).toFixed(4);
  });
  return next;
}

// Full turn: apply the inputs, then remember part of them.
export function advance(network, state, inputs = {}){
  const shift = updateShift(state.shift, inputs);
  const learned = state.learned || {};
  return { activations: step(network, state.activations, inputs, shift, learned), shift, learned };
}

export function clampLearned(value){
  return Math.max(-PARAMS.maxLearned, Math.min(PARAMS.maxLearned, value));
}

// Builds the patient's network and the state they walk in with: the network is
// started from its raw vulnerabilities and run without input until it settles,
// so the starting state is one the network itself sustains.
export function createNetwork(patient){
  const vulnerability = computeVulnerability(patient.personality, patient.functional, patient.hereditaryPsychopathologyTendencies);
  const neuroticism = neuroticismOf(patient.personality);
  const network = {
    vulnerability,
    connectivity: +(PARAMS.connectivityBase + PARAMS.connectivitySlope * neuroticism / 10).toFixed(3),
    thresholds: Object.fromEntries(SYMPTOM_KEYS.map(k => [k, +(PARAMS.thresholdBase - PARAMS.thresholdSlope * vulnerability[k]).toFixed(3)]))
  };
  let activations = { ...vulnerability };
  for(let i = 0; i < PARAMS.warmupSteps; i++) activations = step(network, activations);
  return { network, state: { activations, shift: {} } };
}

// --- Therapist interventions -----------------------------------------------------
// Each kind maps to an input on the symptoms it addresses. Negative is
// therapeutic. `defaultTargets` is used when the classifier names none.
const COGNITIVE = ['culpa', 'autocritica', 'desesperanca', 'catastrofizacao', 'ruminacao'];
export const INTERVENTIONS = {
  validacao_empatica: { label: 'Validação empática', effect: -0.35, therapeutic: true,
    defaultTargets: ['humor_deprimido', 'autocritica', 'isolamento'] },
  escuta_reflexiva: { label: 'Escuta reflexiva', effect: -0.25, therapeutic: true,
    defaultTargets: ['humor_deprimido', 'isolamento'] },
  questionamento_socratico: { label: 'Questionamento socrático', effect: -0.4, therapeutic: true,
    defaultTargets: COGNITIVE, needsAlliance: true },
  reestruturacao_cognitiva: { label: 'Reestruturação cognitiva', effect: -0.45, therapeutic: true,
    defaultTargets: COGNITIVE, needsAlliance: true },
  psicoeducacao: { label: 'Psicoeducação', effect: -0.2, therapeutic: true,
    defaultTargets: ['catastrofizacao', 'desesperanca'], needsAlliance: true },
  exploracao: { label: 'Pergunta exploratória', effect: 0, therapeutic: false, defaultTargets: [] },
  protocolar: { label: 'Protocolar / logística', effect: 0, therapeutic: false, defaultTargets: [] },
  conselho_prematuro: { label: 'Conselho prematuro', effect: 0.25, therapeutic: false,
    defaultTargets: ['autocritica', 'desesperanca'] },
  invalidacao: { label: 'Invalidação', effect: 0.4, therapeutic: false,
    defaultTargets: ['humor_deprimido', 'autocritica', 'isolamento'] },
  confronto_hostil: { label: 'Confronto hostil', effect: 0.5, therapeutic: false,
    defaultTargets: ['irritabilidade', 'tensao', 'evitacao', 'humor_deprimido'] }
};
export const INTERVENTION_KEYS = Object.keys(INTERVENTIONS);

// Mean of the four most active symptoms: the "joint activation" of the paper.
export function jointActivation(activations){
  const top = Object.values(activations).sort((a, b) => b - a).slice(0, 4);
  return top.reduce((a, b) => a + b, 0) / top.length;
}

// Turns a classified intervention into network inputs. Therapeutic effects are
// scaled by the alliance (techniques that ask the patient to question himself
// need trust) and dampened by joint activation (resistance). Harmful effects are
// never dampened: it is easier to make things worse than better.
export function interventionInputs(classification, activations, rapport = 50){
  const kind = INTERVENTIONS[classification?.intervention];
  if(!kind || !kind.effect) return {};
  const named = (classification.targets || []).filter(k => SYMPTOM_BY_KEY[k]);
  const targets = named.length ? named : kind.defaultTargets;
  let effect = kind.effect;
  if(kind.therapeutic){
    const alliance = kind.needsAlliance ? 0.3 + 0.9 * clamp01(rapport / 100) : 0.6 + 0.5 * clamp01(rapport / 100);
    effect *= alliance * (1 - PARAMS.resistance * jointActivation(activations));
  }
  return Object.fromEntries(targets.map(k => [k, +effect.toFixed(4)]));
}

// --- Reading the state --------------------------------------------------------------
export const INTENSITY_BANDS = [
  { min: 0.75, label: 'forte' },
  { min: 0.5, label: 'moderado' },
  { min: 0.3, label: 'leve' }
];

function intensityOf(value){
  const band = INTENSITY_BANDS.find(b => value >= b.min);
  return band ? band.label : null;
}

// The symptoms that should colour the patient's speech right now.
export function activeSymptoms(activations, limit = 4){
  return SYMPTOM_KEYS
    .map(key => ({ ...SYMPTOM_BY_KEY[key], value: activations[key], intensity: intensityOf(activations[key]) }))
    .filter(s => s.intensity)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

// Text block for the patient system prompt: experiential, never clinical.
export function describeStateForPrompt(activations){
  const active = activeSymptoms(activations);
  if(!active.length){
    return '- Neste momento você está relativamente bem: nenhum incômodo emocional domina. Seus problemas existem, mas não estão pesando agora.';
  }
  const joint = jointActivation(activations);
  const lines = active.map(s => `- ${s.felt} (${s.intensity})`);
  const stickiness = joint >= 0.55
    ? 'Esses estados se alimentam uns dos outros e estão grudados em você: uma frase acolhedora do psicólogo alivia um pouco, mas não faz tudo sumir. Não melhore de repente.'
    : 'Esses estados oscilam: com uma conversa que faz sentido para você, eles podem aliviar um pouco.';
  return `${lines.join('\n')}
- ${stickiness}
- Esses estados aparecem no seu jeito de falar, no que você nota e no que você conta, nunca como nome técnico. Você não diz "estou com anedonia"; você diz que nada tem tido graça.`;
}

// Compact snapshot for storage in the chat history.
export function snapshot(activations){
  return Object.fromEntries(SYMPTOM_KEYS.map(k => [k, +activations[k].toFixed(3)]));
}

// Text for the supervision prompt: where the patient started, where they ended,
// and which interventions moved what. `turns` is [{ intervention, before, after }].
export function describeTrajectoryForReview(initial, final, turns){
  const rows = SYMPTOM_KEYS
    .map(k => ({ key: k, label: SYMPTOM_BY_KEY[k].label, start: initial[k], end: final[k] }))
    .filter(r => r.start >= 0.3 || r.end >= 0.3)
    .sort((a, b) => b.start - a.start);
  const table = rows.length
    ? rows.map(r => `- ${r.label}: ${(r.start * 100).toFixed(0)}% → ${(r.end * 100).toFixed(0)}%`).join('\n')
    : '- Nenhum sintoma relevante ativo durante a sessão.';
  const counts = {};
  turns.forEach(t => { if(t.intervention) counts[t.intervention] = (counts[t.intervention] || 0) + 1; });
  const interventions = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${INTERVENTIONS[k]?.label || k}: ${n}`)
    .join(', ') || '(nenhuma classificada)';
  return `Ativação dos sintomas (início → fim da sessão):
${table}
Ativação conjunta: ${(jointActivation(initial) * 100).toFixed(0)}% → ${(jointActivation(final) * 100).toFixed(0)}%
Intervenções do estudante (classificação automática): ${interventions}`;
}

export function symptomLabel(key){
  return SYMPTOM_BY_KEY[key]?.label || key;
}
