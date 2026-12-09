// Run with: node --test tests/*.test.mjs
// Checks that the symptom network shows the properties it was built for:
// vulnerability ordering, spread within communities, persistence of harm,
// resistance under joint activation, and the alliance effect.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNetwork, advance, interventionInputs, jointActivation, computeVulnerability,
  describeStateForPrompt, SYMPTOM_KEYS
} from '../symptomNetwork.js';
import { sanitizeClassification } from '../prompts/interventionPrompt.js';
import { resolveInsightBand } from '../prompts/chatPrompt.js';

const FACETS = ['N', 'E', 'O', 'A', 'C'].flatMap(d => [1, 2, 3, 4, 5, 6].map(i => d + i));
function patient(neuroticism, others, functioning, history = 'Nenhuma'){
  return {
    personality: Object.fromEntries(FACETS.map(f => [f, f[0] === 'N' ? neuroticism : others])),
    functional: Object.fromEntries(['COG', 'MOB', 'SELF', 'REL', 'LIFE', 'SOC'].map(k => [k, functioning])),
    hereditaryPsychopathologyTendencies: history
  };
}
const mild = patient(2, 7, 8);
const average = patient(5, 5, 5);
const vulnerable = patient(6.5, 4, 4, 'Transtornos depressivos');
const severe = patient(8.5, 2.5, 2.5, 'Transtornos depressivos');

function run(model, turns, kind, rapport = 70){
  let state = model.state;
  for(let i = 0; i < turns; i++){
    const k = typeof kind === 'function' ? kind(i) : kind;
    const inputs = k ? interventionInputs({ intervention: k, targets: [] }, state.activations, rapport) : {};
    state = advance(model.network, state, inputs);
  }
  return state;
}
const goodWork = i => (i % 2 ? 'validacao_empatica' : 'questionamento_socratico');

test('starting state grows with vulnerability', () => {
  const joints = [mild, average, vulnerable, severe].map(p => jointActivation(createNetwork(p).state.activations));
  for(let i = 1; i < joints.length; i++) assert.ok(joints[i] > joints[i - 1], `perfil ${i}: ${joints}`);
  assert.ok(joints[0] < 0.2 && joints[3] > 0.7);
});

test('activations always stay within 0-1', () => {
  const model = createNetwork(severe);
  const state = run(model, 20, 'confronto_hostil', 0);
  SYMPTOM_KEYS.forEach(k => assert.ok(state.activations[k] >= 0 && state.activations[k] <= 1));
});

test('family history raises vulnerability of its own symptoms only', () => {
  const base = computeVulnerability(average.personality, average.functional, 'Nenhuma');
  const anx = computeVulnerability(average.personality, average.functional, 'Transtornos de ansiedade');
  assert.ok(anx.preocupacao > base.preocupacao);
  assert.equal(anx.culpa, base.culpa);
});

test('spread stays mostly inside the depressive community', () => {
  const model = createNetwork(average);
  let state = model.state;
  for(let i = 0; i < 5; i++) state = advance(model.network, state, { culpa: 1 });
  const rise = k => state.activations[k] - model.state.activations[k];
  assert.ok(rise('autocritica') > 0.04, 'culpa deveria espalhar para autocrítica');
  assert.ok(rise('humor_deprimido') > 0.04, 'culpa deveria espalhar para humor');
  assert.ok(rise('impulsividade') < 0.02, 'não deveria chegar à impulsividade');
});

test('harm persists after it stops', () => {
  const model = createNetwork(average);
  let state = run(model, 3, 'invalidacao', 30);
  for(let i = 0; i < 10; i++) state = advance(model.network, state);
  assert.ok(jointActivation(state.activations) - jointActivation(model.state.activations) > 0.05);
});

test('therapeutic gains persist after the work stops', () => {
  const model = createNetwork(vulnerable);
  const end = run(model, 15, goodWork);
  let after = end;
  for(let i = 0; i < 5; i++) after = advance(model.network, after);
  assert.ok(jointActivation(after.activations) < jointActivation(model.state.activations) - 0.1);
});

test('resistance: severe cases change proportionally less in one session', () => {
  const relativeDrop = p => {
    const model = createNetwork(p);
    const start = jointActivation(model.state.activations);
    return (start - jointActivation(run(model, 15, goodWork).activations)) / start;
  };
  assert.ok(relativeDrop(severe) < relativeDrop(vulnerable) / 2, 'grave deveria resistir mais');
  assert.ok(relativeDrop(severe) < 0.12, 'uma sessão não deveria resolver um caso grave');
});

test('alliance: the same technique works better with higher rapport', () => {
  const model = createNetwork(vulnerable);
  const lo = interventionInputs({ intervention: 'questionamento_socratico', targets: ['culpa'] }, model.state.activations, 10);
  const hi = interventionInputs({ intervention: 'questionamento_socratico', targets: ['culpa'] }, model.state.activations, 90);
  assert.ok(Math.abs(hi.culpa) > 2 * Math.abs(lo.culpa));
});

test('neutral interventions do not move the network', () => {
  const model = createNetwork(average);
  assert.deepEqual(interventionInputs({ intervention: 'exploracao', targets: ['culpa'] }, model.state.activations), {});
  assert.deepEqual(interventionInputs({ intervention: 'inexistente' }, model.state.activations), {});
});

test('prompt text is experiential, not clinical', () => {
  const text = describeStateForPrompt(createNetwork(vulnerable).state.activations);
  assert.match(text, /tristeza/);
  assert.doesNotMatch(text.split('\n').slice(0, -1).join('\n'), /Anedonia|Humor deprimido/);
});

test('classifier output is sanitized', () => {
  const c = sanitizeClassification({ intervention: 'hack', targets: ['culpa', 'xyz', 'sono', 'tensao', 'fadiga'], rapportDelta: '20' });
  assert.equal(c.intervention, 'protocolar');
  assert.deepEqual(c.targets, ['culpa', 'sono', 'tensao']);
  assert.equal(c.rapportDelta, 20);
});

test('insight bands have no gaps', () => {
  assert.equal(resolveInsightBand(0.33).key, 'low');
  assert.equal(resolveInsightBand(0.37).key, 'medium');
  assert.equal(resolveInsightBand(0.66).key, 'high');
  assert.equal(resolveInsightBand(1).key, 'high');
});

import { parsePatientReply, responseLengthGuidance } from '../prompts/chatPrompt.js';

test('patient reply survives malformed model output', () => {
  assert.equal(parsePatientReply('{"reply": "Oi, tudo bem."}'), 'Oi, tudo bem.');
  assert.equal(parsePatientReply('```json\n{"reply": "Oi."}\n```'), 'Oi.');
  // Cut off mid-string, as when the output budget runs out.
  assert.equal(parsePatientReply('{"reply": "Ah, eu tava sentindo um aperto no peito e uma'), 'Ah, eu tava sentindo um aperto no peito e uma');
  assert.equal(parsePatientReply('{"reply": "Ele disse \\"estresse\\" e'), 'Ele disse "estresse" e');
  assert.equal(parsePatientReply('Só texto, sem JSON.'), 'Só texto, sem JSON.');
  assert.equal(parsePatientReply('{"outra": 1'), '');
  assert.equal(parsePatientReply(''), '');
});

test('reply length follows insight and neuroticism', () => {
  assert.match(responseLengthGuidance(0.1, 0.8), /curtas/);
  assert.match(responseLengthGuidance(0.9, 0.2), /parágrafo/);
});
