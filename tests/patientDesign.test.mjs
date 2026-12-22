// Run with: npm test
// What differentiates simulated patients is drawn outside the model: check it
// is stable per patient, varied across patients, and reaches the prompt.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { speechProfile, turnDirective, caseDesign, LENGTH_LEVELS, ANSWER_MODES } from '../patientDesign.js';
import { buildPatientSystemPrompt, resolvePhase } from '../prompts/chatPrompt.js';

const patients = JSON.parse(readFileSync(new URL('../avaliacao/pacientes.json', import.meta.url)));
const life = {
  casa: [], rotina: 'r', trabalho: 't', dinheiro: 'd', saude: 's', situacoesEmAberto: [], incidentesRecentes: ['i'],
  teoriaLeiga: 'é cansaço', motivoDaBusca: 'm', expectativa: 'e', assuntosQueEvita: [], pontoCego: 'GABARITO-OCULTO',
  conceituacao: { crencaCentral: 'eu não dou conta', origem: 'Cuidou dos irmãos aos nove anos.', regras: ['se eu pedir ajuda, sou fraca'],
    estrategias: ['faz tudo sozinha'], pensamentosAutomaticos: ['vou falhar de novo'], comoApareceHoje: ['não pede ajuda em casa'] }
};

test('the same patient always gets the same profile and design', () => {
  for(const p of patients){
    assert.deepEqual(speechProfile(p), speechProfile({ ...p }));
    assert.deepEqual(caseDesign(p), caseDesign({ ...p }));
  }
});

test('patients differ in how they talk', () => {
  const profiles = patients.map(p => speechProfile(p));
  assert.ok(new Set(profiles.map(p => p.length)).size >= 3, 'tamanhos variados');
  assert.ok(new Set(profiles.map(p => p.modes.join())).size >= 8, 'combinações de jeitos de responder variadas');
  assert.ok(new Set(patients.map(p => caseDesign(p).theme)).size >= 6, 'temas de biografia variados');
  profiles.forEach(p => {
    assert.equal(new Set(p.modes).size, 3);
    p.modes.forEach(m => assert.ok(ANSWER_MODES[m]));
  });
});

test('turn directives vary the length within a patient', () => {
  const p = patients[0];
  const prof = speechProfile(p);
  const words = Array.from({ length: 20 }, (_, i) => turnDirective(p, prof, { exchange: i + 1 }).words);
  const lo = LENGTH_LEVELS[0].min, hi = LENGTH_LEVELS[LENGTH_LEVELS.length - 1].max;
  words.forEach(w => assert.ok(w >= lo && w <= hi));
  assert.ok(new Set(words).size > 10);
  assert.equal(turnDirective(p, prof, { exchange: 3 }).text, turnDirective(p, prof, { exchange: 3 }).text);
});

test('the prompt carries the speech profile, the conceptualisation and the past with its right weight', () => {
  const p = { ...patients[1], life, stories: [] };
  const prof = speechProfile(p);
  const t = buildPatientSystemPrompt(p, resolvePhase(3), null, 50, 0.2, null, '', turnDirective(p, prof, { exchange: 3 }).text);
  assert.match(t, /SEU JEITO DE FALAR/);
  assert.match(t, /eu não dou conta/);
  assert.match(t, /Quando o psicólogo pergunta sobre o passado, você responde de verdade/);
  assert.match(t, /não liga ao que vive hoje/);          // low insight
  assert.match(t, /PARA ESTA RESPOSTA[^\n]*\n- (Tamanho: .*no máximo \d+ palavras|Uma ou duas palavras)/);
  assert.doesNotMatch(t, /GABARITO-OCULTO/);
  assert.doesNotMatch(t, /fala como uma pessoa comum fala/);
  const high = buildPatientSystemPrompt(p, resolvePhase(3), null, 50, 0.8, null, '', '');
  assert.match(high, /consegue enxergar parte da ligação/);
});
