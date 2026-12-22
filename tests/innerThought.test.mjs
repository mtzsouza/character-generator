import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInnerDirective, buildSpeechDirective, sanitizeInner, settleInner, sizeFor, willingnessTendency, describeInnerForReview } from '../prompts/innerPrompt.js';
import { generatePatientTurn, countWords, runTurn } from '../sessionEngine.js';
import { speechProfile, turnDirective } from '../patientDesign.js';
import { readFileSync } from 'node:fs';

const wrap = obj => ({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }] });
const INNER = { entendeu: 'quer saber se eu durmo', sente: 'vergonha', quer: 'mudar de assunto', vaiContar: 'que acordo cedo', vaiGuardar: 'o vinho', vontadeDeFalar: 'quase nada', outraPergunta: 'Você cochila de tarde?' };

function patient(){
  const base = JSON.parse(readFileSync(new URL('../avaliacao/pacientes.json', import.meta.url)))[0];
  return { ...base, life: { casa: 'mora sozinho', teoriaLeiga: 'é cansaço', conceituacao: null }, stories: [] };
}

test('sanitizeInner keeps known fields and rejects empty plans', () => {
  assert.equal(sanitizeInner(null), null);
  assert.equal(sanitizeInner({ entendeu: '', vaiContar: 'x' }), null);
  const s = sanitizeInner({ ...INNER, vontadeDeFalar: 'muito' });
  assert.equal(s.vontadeDeFalar, 'normal');
});

test('willingness follows the sampled length level', () => {
  assert.equal(willingnessTendency({ level: 'curta' }), 'pouco');
  assert.equal(willingnessTendency({ level: 'muito_curta', words: 5 }), 'quase nada');
  assert.equal(willingnessTendency({ level: 'longa' }), 'bastante');
  assert.equal(willingnessTendency({ level: 'media' }), 'normal');
});

test('speech size follows the decision, with a hard maximum', () => {
  const d = { level: 'longa', mode: null };
  assert.equal(sizeFor({ vontadeDeFalar: 'quase nada' }, d).max, 8);
  assert.equal(sizeFor({ vontadeDeFalar: 'pouco' }, d).max, 20);
  assert.equal(sizeFor({ vontadeDeFalar: 'normal' }, d).max, 110);
  assert.equal(sizeFor({ vontadeDeFalar: 'normal' }, { level: 'media', mode: 'monossilabo' }).max, 8);
});

test('the misreading and the amount of talk are settled by the code', () => {
  const s1 = settleInner(sanitizeInner(INNER), { level: 'longa', mode: 'entender_outra_coisa' });
  assert.equal(s1.ouviu, 'Você cochila de tarde?');
  assert.equal(s1.entendeuOutraCoisa, true);
  assert.equal(s1.vontadeDeFalar, 'bastante');
  assert.equal(s1.escolhaDoModelo, 'quase nada');
  const s2 = settleInner(sanitizeInner(INNER), { level: 'media', mode: null });
  assert.equal(s2.entendeu, 'quer saber se eu durmo');
  const text = buildInnerDirective({ level: 'media', mode: 'devolver_pergunta' }, [INNER]);
  assert.match(text, /o que o psicólogo acha/);
  assert.match(text, /Guardou: o vinho/);
  const speech = buildSpeechDirective(s1, { level: 'longa', tic: null }, { tics: ['sabe'] });
  assert.match(speech, /do jeito que ela aparece para você/);
  assert.match(speech, /Não use "sabe"/);
});

test('generatePatientTurn thinks first, then speaks from the plan', async () => {
  const calls = [];
  const generate = async body => {
    calls.push(body);
    if(body.generationConfig.responseSchema.properties.entendeu) return wrap(INNER);
    return wrap({ reply: 'Acordo cedo.' });
  };
  const p = patient();
  const history = [{ role: 'user', text: 'Como você tem dormido?' }];
  const { reply, inner } = await generatePatientTurn(generate, { patient: p, history, rapport: 0.5, symptoms: null, timing: { remainingRatio: 1, isFinalMessage: false } });
  assert.equal(reply, 'Acordo cedo.');
  assert.equal(inner.vaiGuardar, 'o vinho');
  assert.equal(calls.length, 2);
  assert.match(calls[1].systemInstruction.parts[0].text, /Você entendeu assim: quer saber se eu durmo/);
});

test('a failed inner step falls back to the plain directive', async () => {
  let n = 0;
  const generate = async body => {
    n++;
    if(body.generationConfig.responseSchema.properties.entendeu) throw new Error('falhou');
    return wrap({ reply: 'Tô bem.' });
  };
  const { reply, inner } = await generatePatientTurn(generate, { patient: patient(), history: [{ role: 'user', text: 'Oi' }], rapport: 0.5, symptoms: null, timing: { remainingRatio: 1, isFinalMessage: false } });
  assert.equal(reply, 'Tô bem.');
  assert.equal(inner, null);
  assert.equal(n, 2);
});

test('a reply far over its maximum gets one more try, and the shorter stays', async () => {
  const long = Array.from({ length: 400 }, () => 'palavra').join(' ');
  const answers = [wrap(INNER), wrap({ reply: long }), wrap({ reply: 'Durmo mal.' })];
  const generate = async () => answers.shift();
  const { reply } = await generatePatientTurn(generate, { patient: patient(), history: [{ role: 'user', text: 'Dorme bem?' }], rapport: 0.5, symptoms: null, timing: { remainingRatio: 1, isFinalMessage: false } });
  assert.equal(reply, 'Durmo mal.');
});

test('runTurn keeps the plan in the history entry, never in the text sent back', async () => {
  const generate = async body => {
    const props = body.generationConfig.responseSchema.properties;
    if(props.entendeu) return wrap(INNER);
    if(props.reply) return wrap({ reply: 'Acordo cedo.' });
    return wrap({ intervention: 'pergunta_aberta', targets: [], rapportDelta: 0 });
  };
  const { modelEntry } = await runTurn(generate, { patient: patient(), history: [], symptomModel: null, text: 'Como dorme?', timing: { remainingRatio: 1, isFinalMessage: false } });
  assert.equal(modelEntry.text, 'Acordo cedo.');
  assert.equal(modelEntry.inner.sente, 'vergonha');
  assert.match(describeInnerForReview([{ role: 'user', text: 'x' }, modelEntry]), /Resposta 1: entendeu "quer saber se eu durmo"/);
});

test('countWords counts accented words', () => {
  assert.equal(countWords('Não sei, é difícil.'), 4);
});

test('a cut-off preparation answer is asked for once more', async () => {
  const { generateLife } = await import('../sessionEngine.js');
  const answers = [wrap('{"teoriaLeiga": "é cans'), wrap({ teoriaLeiga: 'é cansaço' })];
  const life = await generateLife(async () => answers.shift(), patient());
  assert.equal(life.teoriaLeiga, 'é cansaço');
  await assert.rejects(generateLife(async () => wrap('{"x'), patient()), /incompleta/);
});

test('a misheard question replaces the real one only for the speech step', async () => {
  const calls = [];
  const generate = async body => {
    calls.push(body);
    if(body.generationConfig.responseSchema.properties.entendeu) return wrap(INNER);
    return wrap({ reply: 'Não, de tarde eu trabalho.' });
  };
  // A patient whose answer modes include the misunderstanding.
  const all = JSON.parse(readFileSync(new URL('../avaliacao/pacientes.json', import.meta.url)));
  const base = all.find(x => speechProfile(x).modes.includes('entender_outra_coisa'));
  assert.ok(base, 'no evaluation patient misunderstands');
  const p = { ...base, life: { casa: 'mora sozinho', teoriaLeiga: 'é cansaço', conceituacao: null }, stories: [] };
  const profile = speechProfile(p);
  let exchange = 1;
  while(turnDirective(p, profile, { exchange }).mode !== 'entender_outra_coisa' && exchange < 400) exchange++;
  assert.ok(exchange < 400, 'no misunderstanding turn sampled');
  const history = [];
  for(let i = 1; i < exchange; i++) history.push({ role: 'user', text: 'Hum.' }, { role: 'model', text: 'É.' });
  history.push({ role: 'user', text: 'Como você tem dormido?' });
  const { inner } = await generatePatientTurn(generate, { patient: p, history, rapport: 0.5, symptoms: null, timing: { remainingRatio: 1, isFinalMessage: false } });
  assert.equal(inner.entendeuOutraCoisa, true);
  const speech = calls[calls.length - 1];
  assert.equal(speech.contents[speech.contents.length - 1].parts[0].text, 'Você cochila de tarde?');
  assert.equal(calls[0].contents[calls[0].contents.length - 1].parts[0].text, 'Como você tem dormido?');
  assert.equal(history[history.length - 1].text, 'Como você tem dormido?');
});
