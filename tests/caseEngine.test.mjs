// Run with: npm test
// Checks the between-session engine: determinism, the weight of the alliance,
// homework, life events, measures and the full advance to a new session.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetwork, advance, interventionInputs, jointActivation } from '../symptomNetwork.js';
import { advanceCase, sampleHomework, sampleEvents, scoreMeasures, mulberry32, seedFrom } from '../caseEngine.js';
import { advanceToNextSession, createSymptomModel, sessionMeasures } from '../sessionEngine.js';
import { buildPatientSystemPrompt, resolvePhase } from '../prompts/chatPrompt.js';

const FACETS = ['N', 'E', 'O', 'A', 'C'].flatMap(d => [1, 2, 3, 4, 5, 6].map(i => d + i));
function patient(n, others, functioning, history = 'Nenhuma'){
  return {
    id: 'T-1', name: 'Teste', age: 40, occupation: 'Vendedor',
    personality: Object.fromEntries(FACETS.map(f => [f, f[0] === 'N' ? n : others])),
    functional: Object.fromEntries(['COG', 'MOB', 'SELF', 'REL', 'LIFE', 'SOC'].map(k => [k, functioning])),
    personalityDomains: { N: n, E: others, O: others, A: others, C: others },
    hereditaryPsychopathologyTendencies: history
  };
}
const vulnerable = patient(6.5, 4, 4, 'Transtornos depressivos');
const calm = patient(2.5, 7, 7);

function session(model, start, rapport, turns = 14){
  let st = { activations: start.activations, shift: {}, learned: start.learned };
  for(let t = 0; t < turns; t++){
    const kind = t % 2 ? 'validacao_empatica' : 'questionamento_socratico';
    st = advance(model.network, st, interventionInputs({ intervention: kind, targets: [] }, st.activations, rapport));
  }
  return st;
}

function course(p, rapport, sessions, seed){
  const model = createNetwork(p);
  let cur = { activations: model.state.activations, learned: {} };
  let ongoing = [];
  for(let s = 0; s < sessions; s++){
    const end = session(model, cur, rapport);
    const r = advanceCase({ patient: p, network: model.network, sessionStart: cur, sessionEnd: end, rapportEnd: rapport,
      task: { combinada: true, alvos: ['anedonia'], dificuldade: 'facil' }, days: 7, seed: seed * 100 + s, ongoing });
    cur = r.nextState; ongoing = r.ongoingNext;
  }
  return { start: jointActivation(model.state.activations), end: jointActivation(cur.activations) };
}

test('same case and seed give the same result', () => {
  const model = createNetwork(vulnerable);
  const start = { activations: model.state.activations, learned: {} };
  const end = session(model, start, 60);
  const args = { patient: vulnerable, network: model.network, sessionStart: start, sessionEnd: end, rapportEnd: 60, task: null, days: 7, seed: 42 };
  assert.deepEqual(advanceCase(args), advanceCase(args));
});

test('a stronger alliance leads to more improvement over a course', () => {
  let strong = 0, weak = 0;
  for(let seed = 1; seed <= 25; seed++){
    const a = course(vulnerable, 80, 8, seed);
    const b = course(vulnerable, 30, 8, seed);
    strong += a.start - a.end;
    weak += b.start - b.end;
  }
  assert.ok(strong > weak * 1.1, `forte ${strong.toFixed(2)} vs fraca ${weak.toFixed(2)}`);
});

test('therapy beats the mere passage of time', () => {
  let treated = 0, waiting = 0;
  for(let seed = 1; seed <= 25; seed++){
    const a = course(vulnerable, 75, 8, seed);
    treated += a.start - a.end;
    const model = createNetwork(vulnerable);
    let cur = { activations: model.state.activations, learned: {} };
    for(let s = 0; s < 8; s++){
      const r = advanceCase({ patient: vulnerable, network: model.network, sessionStart: cur, sessionEnd: { ...cur, shift: {} }, rapportEnd: 50, task: null, days: 7, seed: seed * 100 + s });
      cur = r.nextState;
    }
    waiting += jointActivation(model.state.activations) - jointActivation(cur.activations);
  }
  assert.ok(treated > waiting * 2, `terapia ${treated.toFixed(2)} vs espera ${waiting.toFixed(2)}`);
});

test('homework is done more often by conscientious, less tired patients', () => {
  const rate = (p, activations, rapport) => {
    const rng = mulberry32(7);
    let done = 0;
    for(let i = 0; i < 400; i++){
      if(sampleHomework({ patient: p, activations, rapport, task: { combinada: true, alvos: [], dificuldade: 'media' }, rng }).status !== 'nao_feita') done++;
    }
    return done / 400;
  };
  const tired = { fadiga: 0.8, anedonia: 0.8, humor_deprimido: 0.8 };
  const rested = { fadiga: 0.1, anedonia: 0.1, humor_deprimido: 0.1 };
  assert.ok(rate(calm, rested, 70) > rate(vulnerable, tired, 70) + 0.2);
  assert.equal(sampleHomework({ patient: calm, activations: rested, rapport: 70, task: { combinada: false }, rng: Math.random }).status, 'sem_tarefa');
});

test('neuroticism brings more, and more negative, life events', () => {
  const stats = p => {
    const rng = mulberry32(11);
    let n = 0, neg = 0;
    for(let i = 0; i < 300; i++){
      const evs = sampleEvents({ patient: p, days: 7, rng });
      n += evs.length; neg += evs.filter(e => e.valence < 0).length;
    }
    return { n, negShare: neg / n };
  };
  const hi = stats(patient(9, 3, 3)), lo = stats(patient(1, 7, 8));
  assert.ok(hi.n > lo.n && hi.negShare > lo.negShare, JSON.stringify({ hi, lo }));
  const retired = { ...calm, occupation: 'Aposentado' };
  const rng = mulberry32(3);
  for(let i = 0; i < 200; i++) assert.ok(!sampleEvents({ patient: retired, days: 28, rng }).some(e => e.key === 'perda_emprego'));
});

test('measures stay in range and follow the symptom load', () => {
  const low = scoreMeasures(createNetwork(calm).state.activations, mulberry32(1));
  const high = scoreMeasures(createNetwork(patient(9, 2, 2, 'Transtornos depressivos')).state.activations, mulberry32(1));
  for(const m of [low, high]){
    assert.equal(m.phq9.items.length, 9);
    assert.equal(m.gad7.items.length, 7);
    m.phq9.items.concat(m.gad7.items).forEach(v => assert.ok(v >= 0 && v <= 3));
  }
  assert.ok(high.phq9.total > low.phq9.total + 8);
});

test('advancing builds the next session from the case', async () => {
  const p = { ...vulnerable, life: { casa: [{ nome: 'Rita', relacao: 'mãe', comoEsta: 'ok' }], rotina: 'x', trabalho: 'y', situacoesEmAberto: [], incidentesRecentes: ['a'], teoriaLeiga: 'cansaço', motivoDaBusca: 'm', expectativa: 'e', pontoCego: 'p' }, stories: [] };
  const model = createSymptomModel(p);
  const end = session(model, { activations: model.state.activations, learned: {} }, 70, 6);
  const history = [{ role: 'user', text: 'Oi' }, { role: 'model', text: 'Oi.', rapport: 70, symptoms: end }];
  const calls = [];
  const generate = async body => {
    const text = body.contents[0].parts[0].text;
    calls.push(text);
    const answer = text.includes('extrai o que o paciente leva')
      ? { lembrancaDoPaciente: ['Falei do cansaço.'], temas: ['sono'], tarefa: { combinada: true, descricao: 'caminhar', alvos: ['fadiga'], dificuldade: 'facil' } }
      : { relato: ['Rita ficou doente.'], incidentesRecentes: ['queimou a mão'], situacoesEmAberto: [{ titulo: 'Consulta', detalhe: 'marcada', comoVe: 'tranquilo' }] };
    return { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] };
  };
  const { nextPatient } = await advanceToNextSession(generate, { patient: p, history, symptomModel: model, days: 14, seedKey: 'caso' });
  assert.equal(calls.length, 2);
  assert.equal(nextPatient.sessionNumber, 2);
  assert.equal(nextPatient.lastInterval.days, 14);
  assert.deepEqual(nextPatient.life.incidentesRecentes, ['queimou a mão']);
  assert.match(nextPatient.previousSessions, /Sessão 1: Falei do cansaço/);
  assert.match(nextPatient.sinceLastSession, /Rita ficou doente/);
  assert.ok(nextPatient.measures.phq9.total >= 0);

  // The next session starts from the carried state, and the prompt knows it is a return.
  const nextModel = createSymptomModel(nextPatient);
  assert.deepEqual(nextModel.state.activations, { ...createNetwork(p).state.activations, ...nextPatient.startSymptoms.activations });
  const prompt = buildPatientSystemPrompt(nextPatient, resolvePhase(1, 2), null, nextPatient.rapport, 0.3, nextModel.state.activations, '');
  assert.match(prompt, /ESTA É A SESSÃO 2/);
  assert.match(prompt, /Rita ficou doente/);
  assert.doesNotMatch(prompt, /pontoCego|\bp\b.*gabarito/);
  assert.equal(sessionMeasures(nextPatient, nextModel, 's2'), nextPatient.measures);
});
