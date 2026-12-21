// What happens to the patient between one session and the next.
//
// Psychotherapy works over weeks, and change between sessions is never only
// the therapy. This module simulates the days between sessions on the hidden
// symptom network (symptomNetwork.js), with five sources of change:
//
//   1. the session itself: what moved during the session is only partly kept.
//      How much is kept depends on the therapeutic alliance (rapport at the end
//      of the session) and on the homework. Alliance is one of the most robust
//      predictors of outcome (r ≈ .28, Flückiger et al., 2018), and homework
//      compliance adds to it (r ≈ .26, Kazantzis et al., 2016). Harm (an
//      invalidation, a premature advice) is kept more readily than gains;
//   2. the homework: whether it is done depends on conscientiousness, on how
//      tired and anhedonic the patient is, on the alliance and on how hard the
//      task is. Done or half done, it keeps working during the week;
//   3. life events: drawn each interval, more and more negative for people high
//      in neuroticism or with poor functioning (stress generation, Hammen,
//      2006). Big events can stay on for weeks;
//   4. time: a slow natural recovery, faster for less vulnerable symptoms. Part
//      of untreated depression remits within months (Whiteford et al., 2013);
//   5. chance: small daily ups and downs.
//
// Then it replays the same days without the therapy, without the homework and
// without the events (same random draws), to say how much of the change came
// from each source. That split is the supervisor's answer key.
//
// Pure logic, seeded randomness: the same case and seed give the same result.

import { step, jointActivation, SYMPTOM_KEYS, clampLearned, snapshot, PARAMS } from './symptomNetwork.js';
import { LIFE_EVENTS, EVENT_SIZES } from './data/lifeEvents.js';

export const CASE_PARAMS = {
  retentionBase: 0.1,
  retentionAlliance: 0.3,
  retentionHomework: 0.25,
  harmRetention: 0.4,
  allianceCeiling: 0.75,      // weak alliance plateaus lower: ceiling = 1 - this × (1 - alliance)
  measureOffset: 0.1,          // activation at which a PHQ/GAD item starts to score
  homeworkScore: { feita: 1, parcial: 0.5, nao_feita: 0, sem_tarefa: 0.3 },
  homeworkDailyInput: { feita: -0.12, parcial: -0.06 },
  homeworkTrace: { feita: 0.06, parcial: 0.03 },
  naturalRecoveryPerDay: 0.004,
  dailyNoise: 0.06,
  eventsPerWeekBase: 0.6,
  eventsPerWeekNeuroticism: 0.6,
  goodEventStrength: 1.0,
  ongoingStrength: 0.5,
  rapportCarry: 0.8
};

export const INTERVAL_OPTIONS = [
  { days: 7, label: 'Uma semana' },
  { days: 14, label: 'Duas semanas' },
  { days: 28, label: 'Um mês' }
];

// --- Randomness ----------------------------------------------------------------------
export function seedFrom(text){
  let h = 2166136261;
  for(const ch of String(text)){ h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function mulberry32(seed){
  let a = seed >>> 0;
  return function(){
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng){
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function poisson(lambda, rng){
  const limit = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rng(); } while(p > limit);
  return k - 1;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const mean = list => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const domain = (patient, key) => {
  const v = patient.personalityDomains && patient.personalityDomains[key];
  return typeof v === 'number' ? v / 10 : 0.5;
};
const functioning = patient => {
  const f = patient.functional ? Object.values(patient.functional).filter(v => typeof v === 'number') : [];
  return f.length ? mean(f) / 10 : 0.5;
};

// --- Homework -----------------------------------------------------------------------------
const DIFFICULTY = { facil: 0.15, media: 0, dificil: -0.2 };

export function sampleHomework({ patient, activations, rapport, task, rng }){
  if(!task || !task.combinada) return { status: 'sem_tarefa' };
  const load = mean(['fadiga', 'anedonia', 'humor_deprimido'].map(k => activations[k] || 0));
  const attempt = clamp(
    0.25 + 0.4 * domain(patient, 'C') + 0.3 * clamp(rapport / 100, 0, 1) - 0.35 * load + (DIFFICULTY[task.dificuldade] ?? 0),
    0.05, 0.95
  );
  const r = rng();
  const targets = (task.alvos || []).filter(k => SYMPTOM_KEYS.includes(k));
  if(r < attempt * 0.65) return { status: 'feita', targets, descricao: task.descricao };
  if(r < attempt){
    return { status: 'parcial', targets, descricao: task.descricao,
      motivo: rng() < 0.5 ? 'começou e não manteve' : 'fez do próprio jeito, menor do que o combinado' };
  }
  const avoidance = activations.evitacao || 0;
  const motivo = load > 0.55 ? 'faltou energia' : avoidance > 0.5 ? 'foi deixando para depois' : 'esqueceu';
  return { status: 'nao_feita', targets, descricao: task.descricao, motivo };
}

// --- Life events ------------------------------------------------------------------------
const NO_JOB = /aposentad|estudante|desempregad|do lar/i;
const SIZE_ODDS = [['menor', 0.65], ['moderado', 0.28], ['maior', 0.07]];

function pickWeighted(list, rng){
  const total = list.reduce((a, e) => a + e.weight, 0);
  let r = rng() * total;
  for(const e of list){ r -= e.weight; if(r <= 0) return e; }
  return list[list.length - 1];
}

export function sampleEvents({ patient, days, rng }){
  const N = domain(patient, 'N');
  const lambda = (CASE_PARAMS.eventsPerWeekBase + CASE_PARAMS.eventsPerWeekNeuroticism * N) * (days / 7);
  const negativeOdds = clamp(0.45 + 0.3 * (N - 0.5) + 0.2 * (0.5 - functioning(patient)), 0.25, 0.75);
  const available = LIFE_EVENTS.filter(e => !(e.requer === 'trabalho' && NO_JOB.test(patient.occupation || '')));
  const count = poisson(lambda, rng);
  const events = [];
  for(let i = 0; i < count; i++){
    const valence = rng() < negativeOdds ? -1 : 1;
    let r = rng(), size = 'menor';
    for(const [s, p] of SIZE_ODDS){ if(r < p){ size = s; break; } r -= p; }
    let pool = available.filter(e => e.valence === valence && e.size === size && !events.some(x => x.key === e.key));
    if(!pool.length) pool = available.filter(e => e.valence === valence && !events.some(x => x.key === e.key));
    if(!pool.length) continue;
    const e = pickWeighted(pool, rng);
    events.push({ ...e, day: Math.floor(rng() * days) });
  }
  return events.sort((a, b) => a.day - b.day);
}

// --- Measures (the patient filling PHQ-9 and GAD-7) ---------------------------------------
export const PHQ9_ITEMS = [
  'Pouco interesse ou pouco prazer em fazer as coisas',
  'Se sentir para baixo, deprimido(a) ou sem perspectiva',
  'Dificuldade para pegar no sono ou permanecer dormindo, ou dormir mais do que de costume',
  'Se sentir cansado(a) ou com pouca energia',
  'Falta de apetite ou comendo demais',
  'Se sentir mal consigo mesmo(a), ou achar que é um fracasso ou que decepcionou sua família ou a si mesmo(a)',
  'Dificuldade para se concentrar nas coisas',
  'Lentidão para se movimentar ou falar, ou o oposto, estar agitado(a) ou inquieto(a)',
  'Pensar em se ferir de alguma maneira ou que seria melhor estar morto(a)'
];
export const GAD7_ITEMS = [
  'Sentir-se nervoso(a), ansioso(a) ou muito tenso(a)',
  'Não ser capaz de impedir ou de controlar as preocupações',
  'Preocupar-se muito com diversas coisas',
  'Dificuldade para relaxar',
  'Ficar tão agitado(a) que se torna difícil permanecer sentado(a)',
  'Ficar facilmente aborrecido(a) ou irritado(a)',
  'Sentir medo como se algo horrível fosse acontecer'
];
export const ITEM_OPTIONS = ['Nenhuma vez', 'Vários dias', 'Mais da metade dos dias', 'Quase todos os dias'];

function itemScore(activation, rng){
  const base = clamp((activation - CASE_PARAMS.measureOffset) / 0.6, 0, 1) * 3;
  return Math.round(clamp(base + normal(rng) * 0.35, 0, 3));
}

function band(total, cuts){
  return cuts.find(c => total <= c.max).label;
}
const PHQ9_BANDS = [{ max: 4, label: 'mínima' }, { max: 9, label: 'leve' }, { max: 14, label: 'moderada' }, { max: 19, label: 'moderadamente grave' }, { max: 27, label: 'grave' }];
const GAD7_BANDS = [{ max: 4, label: 'mínima' }, { max: 9, label: 'leve' }, { max: 14, label: 'moderada' }, { max: 21, label: 'grave' }];

export function scoreMeasures(activations, rng){
  const a = k => activations[k] || 0;
  const phqActivations = [
    a('anedonia'),
    Math.max(a('humor_deprimido'), a('desesperanca')),
    a('sono'),
    a('fadiga'),
    0.8 * mean([a('humor_deprimido'), a('impulsividade'), a('fadiga')]),
    Math.max(a('autocritica'), a('culpa')),
    mean([a('ruminacao'), a('preocupacao'), a('fadiga')]),
    Math.max(0.8 * a('tensao'), 0.7 * a('fadiga'))
  ];
  const phq = phqActivations.map(v => itemScore(v, rng));
  // Item 9 only rises when hopelessness and low mood are both very high.
  const despair = Math.min(a('desesperanca'), a('humor_deprimido'));
  phq.push(despair > 0.9 ? 2 : despair > 0.8 ? 1 : 0);
  const gad = [
    a('tensao'), a('preocupacao'), Math.max(a('preocupacao'), a('catastrofizacao')),
    a('tensao'), 0.9 * a('tensao'), a('irritabilidade'), a('catastrofizacao')
  ].map(v => itemScore(v, rng));
  const phqTotal = phq.reduce((x, y) => x + y, 0);
  const gadTotal = gad.reduce((x, y) => x + y, 0);
  return {
    phq9: { items: phq, total: phqTotal, faixa: band(phqTotal, PHQ9_BANDS) },
    gad7: { items: gad, total: gadTotal, faixa: band(gadTotal, GAD7_BANDS) }
  };
}

// --- One interval, day by day -------------------------------------------------------------
function simulateInterval({ network, activations, learned, days, events, homework, noise, withEvents = true, withHomework = true }){
  let state = { ...activations };
  const trained = { ...learned };
  for(let d = 0; d < days; d++){
    const inputs = {};
    const add = (k, v) => { inputs[k] = (inputs[k] || 0) + v; };
    SYMPTOM_KEYS.forEach((k, i) => add(k, noise[d][i]));
    if(withEvents){
      events.forEach(e => {
        const active = e.ongoing || (d >= e.day && d < e.day + e.days);
        if(!active) return;
        const strength = EVENT_SIZES[e.size].input * (e.ongoing ? CASE_PARAMS.ongoingStrength : 1);
        e.targets.forEach(t => add(t, e.valence < 0 ? strength : -strength * CASE_PARAMS.goodEventStrength));
      });
    }
    if(withHomework && CASE_PARAMS.homeworkDailyInput[homework.status]){
      (homework.targets || []).forEach(t => add(t, CASE_PARAMS.homeworkDailyInput[homework.status]));
    }
    SYMPTOM_KEYS.forEach(k => {
      trained[k] = clampLearned((trained[k] || 0) + CASE_PARAMS.naturalRecoveryPerDay * (1 - (network.vulnerability[k] || 0.5)));
    });
    state = step(network, state, inputs, {}, trained);
  }
  if(withEvents){
    events.filter(e => !e.ongoing).forEach(e => e.targets.forEach(t => {
      const trace = EVENT_SIZES[e.size].trace;
      trained[t] = clampLearned((trained[t] || 0) + (e.valence < 0 ? -trace : trace * 0.8));
    }));
  }
  if(withHomework && CASE_PARAMS.homeworkTrace[homework.status]){
    (homework.targets || []).forEach(t => { trained[t] = clampLearned((trained[t] || 0) + CASE_PARAMS.homeworkTrace[homework.status]); });
  }
  return { activations: state, learned: trained };
}

// What the session left: in-session threshold shifts, kept in part.
function consolidate(learned, shift, rapport, homeworkStatus){
  const retention = clamp(
    CASE_PARAMS.retentionBase + CASE_PARAMS.retentionAlliance * clamp(rapport / 100, 0, 1) +
    CASE_PARAMS.retentionHomework * CASE_PARAMS.homeworkScore[homeworkStatus],
    0, 1
  );
  const next = { ...learned };
  // Diminishing returns: the more a symptom has already improved (or been
  // aggravated), the less one more session moves it. This is the shape of the
  // dose-response curve in psychotherapy.
  Object.entries(shift || {}).forEach(([k, s]) => {
    const current = next[k] || 0;
    const ceiling = PARAMS.maxLearned * (1 - CASE_PARAMS.allianceCeiling * (1 - clamp(rapport / 100, 0, 1)));
    const room = s > 0 ? 1 - Math.max(0, current) / ceiling : 1 - Math.max(0, -current) / PARAMS.maxLearned;
    next[k] = clampLearned(current + (s > 0 ? retention : CASE_PARAMS.harmRetention) * s * Math.max(0, room));
  });
  return { learned: next, retention };
}

// --- Whole step from one session to the next ---------------------------------------------
// sessionStart: { activations, learned } when the session began
// sessionEnd:   { activations, shift, learned } at the last patient reply
// ongoing:      events still weighing from earlier intervals
export function advanceCase({ patient, network, sessionStart, sessionEnd, rapportEnd, task, days = 7, seed, ongoing = [] }){
  const rng = mulberry32(seed);
  const homework = sampleHomework({ patient, activations: sessionEnd.activations, rapport: rapportEnd, task, rng });
  const fresh = sampleEvents({ patient, days, rng });
  const continuing = ongoing.map(e => ({ ...e, ongoing: true }));
  const events = [...continuing, ...fresh];
  const noise = Array.from({ length: days }, () => SYMPTOM_KEYS.map(() => normal(rng) * CASE_PARAMS.dailyNoise));

  const startLearned = sessionStart.learned || {};
  const full = consolidate(startLearned, sessionEnd.shift, rapportEnd, homework.status);
  const noHomework = consolidate(startLearned, sessionEnd.shift, rapportEnd, homework.status === 'sem_tarefa' ? 'sem_tarefa' : 'nao_feita');
  const run = (activations, learned, opts = {}) => simulateInterval({ network, activations, learned, days, events, homework, noise, ...opts });

  const result = run(sessionEnd.activations, full.learned);
  const withoutTherapy = run(sessionStart.activations, startLearned, { withHomework: false });
  const withoutHomework = run(sessionEnd.activations, noHomework.learned, { withHomework: false });
  const withoutEvents = run(sessionEnd.activations, full.learned, { withEvents: false });

  const J = jointActivation;
  const end = J(result.activations);
  const total = J(sessionStart.activations) - end;
  const therapyAll = J(withoutTherapy.activations) - end;
  const tarefa = J(withoutHomework.activations) - end;
  const eventos = J(withoutEvents.activations) - end;
  const sessao = therapyAll - tarefa;

  const ongoingNext = [
    ...continuing.map(e => ({ ...e, weeksLeft: (e.weeksLeft ?? e.weeks ?? 1) - days / 7 })),
    ...fresh.filter(e => e.weeks).map(e => ({ ...e, weeksLeft: e.weeks - (days - e.day) / 7 }))
  ].filter(e => e.weeksLeft > 0).map(({ ongoing: _o, day: _d, ...e }) => e);

  return {
    days,
    nextState: { activations: snapshot(result.activations), learned: result.learned },
    nextRapport: Math.round(50 + CASE_PARAMS.rapportCarry * (rapportEnd - 50)),
    homework,
    events: fresh.map(({ key, label, valence, size, day, targets }) => ({ key, label, valence, size, day, targets })),
    ongoing: continuing.map(({ key, label, valence, size }) => ({ key, label, valence, size })),
    ongoingNext,
    retention: full.retention,
    measures: scoreMeasures(result.activations, rng),
    joint: { inicioSessao: J(sessionStart.activations), fimSessao: J(sessionEnd.activations), proximaSessao: end },
    attribution: { total, sessao, tarefa, eventos, tempoEAcaso: total - sessao - tarefa - eventos }
  };
}
