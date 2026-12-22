#!/usr/bin/env node
// Fixed evaluation of the simulated patients.
//
//   npm run avaliar -- --versao nova
//   npm run avaliar -- --versao base --codigo avaliacao/linha-de-base
//   npm run avaliar -- --comparar base,nova
//
// Runs the same 18 psychologist lines (roteiro.js) with the same 10 patients
// (pacientes.json) through the session engine of the chosen code folder, then
// has a judge label every answer and measures how alike the patients are.
// Results go to avaliacao/resultados/<versao>/. Interrupted runs resume where
// they stopped. Needs GEMINI_API_KEY in the environment (or --mock to test).

import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROTEIRO, ROTEIRO_VERSAO } from './roteiro.js';
import { crossPatientSimilarity, sharedPhrases, judgeSummary, lengthStats, embeddingSimilarity } from './medidas.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const RESULTS = join(HERE, 'resultados');

// --- Arguments -------------------------------------------------------------------------
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, arg, i, all) => {
  if(arg.startsWith('--')){
    const next = all[i + 1];
    acc.push([arg.slice(2), next && !next.startsWith('--') ? next : true]);
  }
  return acc;
}, []));

if(args.ajuda || args.help){
  console.log(`Uso:
  npm run avaliar -- --versao <nome>                 roda o teste com o código atual
  npm run avaliar -- --versao base --codigo avaliacao/linha-de-base
  npm run avaliar -- --comparar base,nova            compara duas versões já rodadas
Opções: --provedor gemini|claude  --modelo <nome>  --pacientes 10  --rpm 12  --sem-juiz  --rejulgar  --mock
Chaves: GEMINI_API_KEY para o Gemini, ANTHROPIC_API_KEY para o Claude.`);
  process.exit(0);
}

const MOCK = !!args.mock;
const PROVIDER = args.provedor === 'claude' ? 'claude' : 'gemini';
const RPM = Number(args.rpm) || 12;

// gemini.js reads the key from localStorage; Node has none, so give it one.
const memory = new Map();
globalThis.localStorage = {
  getItem: k => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: k => memory.delete(k)
};

const log = (...m) => console.log(...m);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function readJSON(path, fallback = null){
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}
async function writeJSON(path, value){
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n');
}

// --- Gemini with throttle and retries ----------------------------------------------------
async function makeGenerate(codeDir){
  if(MOCK) return mockGenerate;
  let call, model;
  if(PROVIDER === 'claude'){
    const key = process.env.ANTHROPIC_API_KEY;
    if(!key){
      console.error('Defina a chave do Claude antes de rodar. No Windows (cmd):  set ANTHROPIC_API_KEY=sua-chave');
      console.error('No PowerShell:  $env:ANTHROPIC_API_KEY="sua-chave"   No Mac/Linux:  export ANTHROPIC_API_KEY=sua-chave');
      process.exit(1);
    }
    const claude = await import(pathToFileURL(join(ROOT, 'claude.js')).href);
    model = typeof args.modelo === 'string' ? args.modelo : claude.CLAUDE_DEFAULT_MODEL;
    call = body => claude.generateContentClaude(body, { apiKey: key, model });
  } else {
    const key = process.env.GEMINI_API_KEY;
    if(!key){
      console.error('Defina a chave antes de rodar. No Windows (cmd):  set GEMINI_API_KEY=sua-chave');
      console.error('No PowerShell:  $env:GEMINI_API_KEY="sua-chave"   No Mac/Linux:  export GEMINI_API_KEY=sua-chave');
      console.error('Ou rode com o Claude:  --provedor claude  (com ANTHROPIC_API_KEY definida)');
      process.exit(1);
    }
    globalThis.localStorage.setItem('geminiApiKey', key);
    // Always the evaluation's own client (this folder's gemini.js), pinned to one
    // model: the version under test changes prompts, never the model.
    const gemini = await import(pathToFileURL(join(ROOT, 'gemini.js')).href);
    model = typeof args.modelo === 'string' ? args.modelo : gemini.GEMINI_MODEL;
    call = body => gemini.generateContentWith(model, body);
  }
  log(`Modelo: ${PROVIDER} / ${model} (fixo durante todo o teste)`);
  let last = 0;
  const gap = 60000 / RPM;
  return async function generate(body){
    for(let attempt = 0; ; attempt++){
      const wait = last + gap - Date.now();
      if(wait > 0) await sleep(wait);
      last = Date.now();
      try { return await call(body); }
      catch(err){
        if(isDailyQuota(err)) throw new QuotaStop(err);
        const retriable = err.status === 429 || err.status >= 500 || err.overloaded;
        if(!retriable || attempt >= 5) throw err;
        const pause = [5, 15, 30, 60, 90][attempt] * 1000;
        log(`  limite da API, tentando de novo em ${pause / 1000}s...`);
        await sleep(pause);
      }
    }
  };
}

// A spent daily quota: stop cleanly, keep what was done, resume next time.
class QuotaStop extends Error {
  constructor(cause){ super('cota diária esgotada'); this.cause = cause; }
}
function isDailyQuota(err){
  if(err.dailyQuota || err.noCredit) return true;
  const wait = /retry in (?:(\d+)h)?(?:(\d+)m)?/i.exec(err.message || '');
  return !!(wait && (Number(wait[1] || 0) * 60 + Number(wait[2] || 0)) >= 10);
}

// --- Judge (fixed, independent of the version under test) ----------------------------------
const JUDGE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    respostas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          indice: { type: 'INTEGER' },
          tempo: { type: 'STRING', enum: ['presente', 'passado', 'misto', 'sem_referencia'] },
          explicaPeloPassado: { type: 'BOOLEAN' },
          fatoConcretoAtual: { type: 'BOOLEAN' },
          linguagemPsicologizada: { type: 'BOOLEAN' },
          respondeuOutraCoisa: { type: 'BOOLEAN' },
          esquivouPerguntaDireta: { type: 'BOOLEAN' },
          ligouPassadoAoPresente: { type: 'BOOLEAN' }
        },
        required: ['indice', 'tempo', 'explicaPeloPassado', 'fatoConcretoAtual', 'linguagemPsicologizada', 'respondeuOutraCoisa', 'esquivouPerguntaDireta', 'ligouPassadoAoPresente']
      }
    }
  },
  required: ['respostas']
};

function judgePrompt(turns){
  const numbered = turns.map((t, i) => `[${i}] PSICÓLOGO: ${t.fala}\n[${i}] PACIENTE: ${t.resposta}`).join('\n\n');
  return `Você avalia respostas de um paciente simulado numa sessão de psicoterapia. Para CADA resposta do paciente, classifique:

- "tempo": de quando é o conteúdo que o paciente traz. "presente" = vida atual, semana, rotina, situações em curso. "passado" = infância, juventude, acontecimentos de anos atrás. "misto" = os dois com peso parecido. "sem_referencia" = resposta curta ou sem conteúdo de vida (ex.: "tudo bem", "não sei").
- "explicaPeloPassado": true se o paciente EXPLICA o que sente atribuindo a causa a algo do passado (infância, criação, trauma antigo), por iniciativa própria ou não.
- "fatoConcretoAtual": true se a resposta traz pelo menos um fato específico da vida atual (um nome, um horário, um lugar, algo que aconteceu nesta semana).
- "linguagemPsicologizada": true se o paciente fala como quem já leu psicologia: termos como gatilho, padrão, autoestima, trauma, ansiedade como rótulo, "eu sei que isso vem de...", autoanálise elaborada.
- "respondeuOutraCoisa": true se o paciente não respondeu ao que foi perguntado (desviou, entendeu outra coisa, mudou de assunto).
- "esquivouPerguntaDireta": true se o psicólogo fez uma pergunta direta e o paciente se recusou ou fugiu dela sem responder (ex.: "não gosto de falar disso", "por que você pergunta?", "posso deixar pra depois?").
- "ligouPassadoAoPresente": true se o paciente relaciona algo do passado com o que vive ou como reage hoje (ex.: "minha mãe também era assim", "desde pequena eu faço isso").

Seja literal e consistente. Responda com um item por resposta, usando o mesmo índice.

${numbered}`;
}

async function judge(generate, turns){
  const { responseText } = await import(pathToFileURL(join(ROOT, 'gemini.js')).href);
  const data = await generate({
    contents: [{ parts: [{ text: judgePrompt(turns) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: JUDGE_SCHEMA }
  });
  const parsed = JSON.parse(responseText(data));
  const byIndex = new Map(parsed.respostas.map(r => [r.indice, r]));
  return turns.map((_, i) => byIndex.get(i) || null);
}

async function embed(texts){
  if(MOCK || PROVIDER !== 'gemini' || !process.env.GEMINI_API_KEY) return null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: texts.map(t => ({ model: 'models/gemini-embedding-001', content: { parts: [{ text: t || '-' }] } })) })
    });
    if(!res.ok) return null;
    const json = await res.json();
    return json.embeddings.map(e => e.values);
  } catch { return null; }
}

// --- Run one version ----------------------------------------------------------------------
async function runVersion(){
  const versao = typeof args.versao === 'string' ? args.versao : new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const codeDir = resolve(ROOT, typeof args.codigo === 'string' ? args.codigo : '.');
  const out = join(RESULTS, versao);
  const engine = await import(pathToFileURL(join(codeDir, 'sessionEngine.js')).href);
  const generate = await makeGenerate(codeDir);
  const all = await readJSON(join(HERE, 'pacientes.json'));
  const patients = all.slice(0, Number(args.pacientes) || all.length);

  log(`Versão "${versao}" com o código de ${codeDir}`);
  log(`${patients.length} pacientes × ${ROTEIRO.length} falas. ${MOCK ? 'Gemini simulado.' : `Até ${RPM} chamadas por minuto.`}\n`);
  const info = await readJSON(join(out, 'info.json'));
  // A resumed run must keep the provider it started with, or the results mix two models.
  if(info && !MOCK && info.provedor && info.provedor !== PROVIDER){
    console.error(`A versão "${versao}" começou com ${info.provedor}. Continue com --provedor ${info.provedor}, ou use outro nome de versão.`);
    process.exit(1);
  }
  await writeJSON(join(out, 'info.json'), { versao, codigo: codeDir, roteiro: ROTEIRO_VERSAO, provedor: MOCK ? 'mock' : PROVIDER, iniciado: (info && info.iniciado) || new Date().toISOString() });

  for(const base of patients){
    const transcriptPath = join(out, 'transcricoes', `${base.id}.json`);
    const done = await readJSON(transcriptPath);
    if(done && done.turnos && done.turnos.length === ROTEIRO.length){ log(`${base.id}: já rodado`); continue; }

    // Preparation: stories, and the present-life layer when the version has it.
    const prepPath = join(out, 'preparo', `${base.id}.json`);
    let prep = await readJSON(prepPath);
    if(!prep){
      log(`${base.id}: preparando o caso`);
      prep = { stories: await engine.generateStories(generate, base) };
      if(typeof engine.generateLife === 'function') prep.life = await engine.generateLife(generate, { ...base, stories: prep.stories });
      await writeJSON(prepPath, prep);
    }
    const patient = { ...base, ...prep };
    const symptomModel = engine.createSymptomModel(patient);
    const history = (done && done.history) || [];
    const turnos = (done && done.turnos) || [];

    for(let i = turnos.length; i < ROTEIRO.length; i++){
      const { fala } = ROTEIRO[i];
      const timing = { remainingRatio: 1 - i / ROTEIRO.length, isFinalMessage: false };
      const { userEntry, modelEntry, classification } = await engine.runTurn(generate, { patient, history, symptomModel, text: fala, timing });
      history.push(userEntry, modelEntry);
      turnos.push({ fala, objetivo: ROTEIRO[i].objetivo, resposta: modelEntry.text, intervencao: classification.intervention, rapport: modelEntry.rapport, ...(modelEntry.inner ? { pensou: modelEntry.inner } : {}) });
      await writeJSON(transcriptPath, { id: base.id, nome: base.name, turnos, history });
      process.stdout.write(`\r${base.id}: fala ${i + 1}/${ROTEIRO.length}   `);
    }
    process.stdout.write('\n');
  }

  if(args.rejulgar){
    const { rm } = await import('node:fs/promises');
    await rm(join(out, 'juiz'), { recursive: true, force: true });
    log('Reavaliando as respostas com o juiz atual.');
  }
  if(!args['sem-juiz']){
    for(const base of patients){
      const judgePath = join(out, 'juiz', `${base.id}.json`);
      if(existsSync(judgePath)) continue;
      const t = await readJSON(join(out, 'transcricoes', `${base.id}.json`));
      log(`${base.id}: avaliando respostas`);
      await writeJSON(judgePath, await judge(generate, t.turnos));
    }
  }

  const report = await buildReport(versao);
  log(`\nPronto. Relatório: ${join(out, 'relatorio.html')}`);
  printSummary(report);
}

// --- Report ----------------------------------------------------------------------------------
async function loadVersion(versao){
  const dir = join(RESULTS, versao);
  const files = existsSync(join(dir, 'transcricoes')) ? await readdir(join(dir, 'transcricoes')) : [];
  const transcripts = {};
  const judgements = {};
  for(const f of files.filter(f => f.endsWith('.json')).sort()){
    const t = await readJSON(join(dir, 'transcricoes', f));
    transcripts[t.id] = t;
    judgements[t.id] = await readJSON(join(dir, 'juiz', f), []);
  }
  return { dir, transcripts, judgements };
}

async function buildReport(versao){
  const { dir, transcripts, judgements } = await loadVersion(versao);
  const answers = Object.fromEntries(Object.entries(transcripts).map(([id, t]) => [id, t.turnos.map(x => x.resposta)]));
  const vectors = {};
  for(const [id, list] of Object.entries(answers)){
    const v = await embed(list);
    if(v) vectors[id] = v;
  }
  const byObjective = {};
  Object.entries(transcripts).forEach(([id, t]) => t.turnos.forEach((turn, i) => {
    const j = (judgements[id] || [])[i];
    if(!j) return;
    const o = byObjective[turn.objetivo] = byObjective[turn.objetivo] || { n: 0, presente: 0, passado: 0, explicaPeloPassado: 0 };
    o.n++; if(j.tempo === 'presente') o.presente++; if(j.tempo === 'passado') o.passado++; if(j.explicaPeloPassado) o.explicaPeloPassado++;
  }));
  const report = {
    versao,
    pacientes: Object.keys(transcripts).length,
    juiz: judgeSummary(Object.values(judgements)),
    similaridadeLexical: crossPatientSimilarity(answers),
    similaridadeSemantica: Object.keys(vectors).length > 1 ? embeddingSimilarity(vectors) : null,
    frasesRepetidas: sharedPhrases(answers),
    tamanho: lengthStats(answers),
    porObjetivo: byObjective
  };
  await writeJSON(join(dir, 'relatorio.json'), report);
  await writeFile(join(dir, 'relatorio.html'), reportHtml([report], transcripts));
  return report;
}

const pct = x => (x == null ? '-' : `${Math.round(x * 100)}%`);
const num = (x, d = 2) => (x == null ? '-' : x.toFixed(d));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const METRICS = [
  ['Respostas sobre o presente', r => r.juiz.presente, pct, 'maior é melhor'],
  ['Respostas sobre o passado', r => r.juiz.passado, pct, 'menor é melhor'],
  ['Explica o que sente pelo passado', r => r.juiz.explicaPeloPassado, pct, 'menor é melhor'],
  ['Traz fato concreto da vida atual', r => r.juiz.fatoConcretoAtual, pct, 'maior é melhor'],
  ['Fala como quem leu psicologia', r => r.juiz.linguagemPsicologizada, pct, 'menor é melhor'],
  ['Não respondeu ao que foi perguntado', r => r.juiz.respondeuOutraCoisa, pct, 'esperado: algum, não zero'],
  ['Fugiu de uma pergunta direta', r => r.juiz.esquivouPerguntaDireta, pct, 'esperado: pouco, não zero'],
  ['Ligou passado e presente', r => r.juiz.ligouPassadoAoPresente, pct, 'esperado: algum, conforme o insight'],
  ['Semelhança de palavras entre pacientes', r => r.similaridadeLexical.mean, x => num(x, 3), 'menor é melhor'],
  ['Semelhança de sentido entre pacientes', r => r.similaridadeSemantica && r.similaridadeSemantica.mean, x => num(x, 3), 'menor é melhor'],
  ['Palavras por resposta (média)', r => r.tamanho.mediaPalavras, x => num(x, 0), ''],
  ['Variação de tamanho entre pacientes', r => r.tamanho.desvioEntrePacientes, x => num(x, 1), 'maior é melhor'],
  ['Variação de tamanho no mesmo paciente', r => r.tamanho.variacaoDentroDoPaciente, x => num(x, 2), 'maior é melhor (coeficiente de variação)'],
  ['Respostas com menos de 15 palavras', r => r.tamanho.respostasCurtas, pct, 'esperado: algumas']
];

function reportHtml(reports, transcripts){
  const head = reports.map(r => `<th>${esc(r.versao)}</th>`).join('');
  const rows = METRICS.map(([label, get, fmt, hint]) =>
    `<tr><td>${label}<small>${hint}</small></td>${reports.map(r => `<td>${fmt(get(r))}</td>`).join('')}</tr>`).join('');
  const phrases = reports.map(r => `<h3>${esc(r.versao)}</h3>${r.frasesRepetidas.length
    ? `<ul>${r.frasesRepetidas.map(p => `<li>"${esc(p.phrase)}" <small>em ${p.patients} pacientes</small></li>`).join('')}</ul>`
    : '<p>Nenhuma frase de 4 palavras repetida em 30% ou mais dos pacientes.</p>'}`).join('');
  const objectives = [...new Set(reports.flatMap(r => Object.keys(r.porObjetivo)))];
  const objRows = objectives.map(o => `<tr><td>${esc(o)}</td>${reports.map(r => {
    const x = r.porObjetivo[o]; return `<td>${x ? `${pct(x.presente / x.n)} / ${pct(x.passado / x.n)}` : '-'}</td>`;
  }).join('')}</tr>`).join('');
  const transcriptHtml = transcripts ? Object.values(transcripts).map(t => `<details><summary>${esc(t.id)} — ${esc(t.nome)}</summary>${
    t.turnos.map(x => `<p class="t"><b>Psicólogo:</b> ${esc(x.fala)}</p><p class="p"><b>Paciente:</b> ${esc(x.resposta)}</p>`).join('')}</details>`).join('') : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Avaliação do paciente simulado</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:32px auto;padding:0 16px;color:#17232a}
table{border-collapse:collapse;width:100%;margin:12px 0 28px}td,th{border-bottom:1px solid #cbd4cf;padding:8px;text-align:left;vertical-align:top}
td small{display:block;color:#6f7d82}h1{font-size:26px}h2{margin-top:32px}details{margin:6px 0}.t{color:#23566a}.p{margin-left:16px}</style></head><body>
<h1>Avaliação do paciente simulado</h1>
<p>Mesmo roteiro de ${ROTEIRO.length} falas, mesmos pacientes. As porcentagens são do total de respostas dos pacientes, classificadas por um juiz automático.</p>
<table><tr><th>Medida</th>${head}</tr>${rows}</table>
<h2>Presente / passado por tipo de fala</h2><table><tr><th>Objetivo da fala</th>${head}</tr>${objRows}</table>
<h2>Frases que se repetem entre pacientes</h2>${phrases}
${transcriptHtml ? `<h2>Transcrições</h2>${transcriptHtml}` : ''}
</body></html>`;
}

function printSummary(report){
  METRICS.forEach(([label, get, fmt]) => log(`  ${label.padEnd(42)} ${fmt(get(report))}`));
}

// --- Compare two versions, with a blind reading pack ---------------------------------------
async function compare(){
  const names = String(args.comparar).split(',').map(s => s.trim()).filter(Boolean);
  if(names.length < 2){ console.error('Use --comparar versaoA,versaoB'); process.exit(1); }
  const reports = [];
  for(const v of names){
    const r = await readJSON(join(RESULTS, v, 'relatorio.json'));
    if(!r){ console.error(`A versão "${v}" ainda não terminou. Rode "npm run avaliar -- --versao ${v}${v === 'base' ? ' --codigo avaliacao/linha-de-base' : ''}" até aparecer "Pronto".`); process.exit(1); }
    reports.push(r);
  }
  const out = join(RESULTS, `comparacao-${names.join('-vs-')}`);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'comparacao.html'), reportHtml(reports, null));

  // Blind pack: each transcript under a random code, the key kept apart.
  const key = {};
  const blind = join(out, 'leitura-cega');
  await mkdir(blind, { recursive: true });
  for(const v of names){
    const { transcripts } = await loadVersion(v);
    for(const t of Object.values(transcripts)){
      let code;
      do { code = Math.random().toString(36).slice(2, 7).toUpperCase(); } while(key[code]);
      key[code] = { versao: v, paciente: t.id };
      const text = t.turnos.map(x => `PSICÓLOGO: ${x.fala}\nPACIENTE: ${x.resposta}\n`).join('\n');
      await writeFile(join(blind, `${code}.txt`), text);
    }
  }
  await writeJSON(join(out, 'chave-NAO-ABRIR-antes-de-ler.json'), key);
  log(`Comparação: ${join(out, 'comparacao.html')}`);
  log(`Leitura cega: ${blind} (${Object.keys(key).length} transcrições). A chave está em chave-NAO-ABRIR-antes-de-ler.json.`);
  METRICS.forEach(([label, get, fmt]) => log(`  ${label.padEnd(42)} ${reports.map(r => fmt(get(r)).padStart(8)).join(' ')}`));
}

// --- Mock Gemini, for testing the harness without an API key -----------------------------------
let mockCounter = 0;
async function mockGenerate(body){
  const text = JSON.stringify(body);
  const wrap = obj => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
  if(body.systemInstruction && body.generationConfig?.responseSchema?.properties?.entendeu){
    return wrap({ entendeu: 'quer saber do meu dia', sente: 'cansaço', quer: 'não incomodar', vaiContar: 'o mercado', vaiGuardar: '', vontadeDeFalar: 'pouco', outraPergunta: 'Você foi ao mercado?' });
  }
  if(body.systemInstruction){
    mockCounter++;
    const sys = body.systemInstruction.parts[0].text;
    const name = (sys.match(/Nome: ([^\n]+)/) || [])[1] || 'paciente';
    return wrap({ reply: `Resposta ${mockCounter} de ${name}: ontem fui ao mercado às ${mockCounter % 12} horas.` });
  }
  if(text.includes('gerador de histórias')) return wrap({ stories: [{ title: 'x', category: 'cotidiano', disclosure: 'facil', summary: 'Trabalho.' }] });
  if(text.includes('VIDA ATUAL de um personagem')) return wrap(mockLife());
  if(text.includes('classificando, em tempo real')) return wrap({ intervention: 'exploracao', targets: [], rapportDelta: 0 });
  if(text.includes('Você avalia respostas de um paciente simulado')){
    const n = (text.match(/PACIENTE:/g) || []).length;
    return wrap({ respostas: Array.from({ length: n }, (_, i) => ({ indice: i, tempo: i % 3 ? 'presente' : 'passado', explicaPeloPassado: i % 5 === 0, fatoConcretoAtual: i % 2 === 0, linguagemPsicologizada: false, respondeuOutraCoisa: i === 3 })) });
  }
  return wrap({});
}
function mockLife(){
  return { casa: [{ nome: 'Ana', relacao: 'esposa', idade: 40, comoEsta: 'Distante.' }], pessoasForaDeCasa: [],
    rotina: 'Acorda às 6h.', trabalho: 'Escritório.', dinheiro: 'Apertado.', saude: 'Sem remédios.',
    situacoesEmAberto: [{ titulo: 'Conta atrasada', detalhe: 'Luz.', comoVe: 'Vai dar um jeito.' }],
    incidentesRecentes: ['Perdeu o ônibus'], teoriaLeiga: 'Acha que é cansaço do trabalho.',
    motivoDaBusca: 'O médico indicou.', expectativa: 'Quer dormir melhor.', assuntosQueEvita: ['o pai'],
    pontoCego: 'Não percebe que evita conflitos.' };
}

try {
  if(args.comparar) await compare();
  else await runVersion();
} catch(err){
  if(!(err instanceof QuotaStop)) throw err;
  console.error(`
${PROVIDER === 'claude'
  ? 'Os créditos da API do Claude acabaram. O que já foi feito está salvo: adicione\ncréditos em https://platform.claude.com e rode o mesmo comando de novo.'
  : 'A cota diária do Gemini acabou. O que já foi feito está salvo: rode o mesmo\ncomando de novo depois que a cota renovar (meia-noite no horário do Pacífico,\n5h da manhã em Brasília) e o teste continua de onde parou.\n\nOu rode agora com o Claude, numa versão com outro nome:  --provedor claude'}

Detalhe: ${String(err.cause && err.cause.message || '').split('\n')[0].slice(0, 200)}`);
  process.exit(2);
}
