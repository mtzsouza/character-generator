// Metrics for the evaluation report. Pure functions, no API calls.

const STOPWORDS = new Set(('a o e é de do da dos das em no na nos nas um uma uns umas que se eu me mim meu minha ' +
  'você vc pra para por com sem mas mais ou já não nao sim tá ta isso esse essa este esta aqui lá ' +
  'ele ela eles elas a gente gente foi era ser ter tem tinha só bem muito pouco também como quando ' +
  'porque né assim então aí tipo coisa coisas').split(/\s+/));

export function words(text){
  return (text || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/).filter(Boolean);
}

function ngrams(tokens, n){
  const out = new Set();
  for(let i = 0; i + n <= tokens.length; i++) out.add(tokens.slice(i, i + n).join(' '));
  return out;
}

function jaccard(a, b){
  if(!a.size && !b.size) return 0;
  let inter = 0;
  a.forEach(x => { if(b.has(x)) inter++; });
  return inter / (a.size + b.size - inter);
}

// Mean pairwise similarity between different patients' answers to the same
// line. Content words only, unigrams + bigrams: high means patients are saying
// the same things.
export function crossPatientSimilarity(answersByPatient){
  const ids = Object.keys(answersByPatient);
  const lines = Math.max(0, ...ids.map(id => answersByPatient[id].length));
  const perLine = [];
  for(let i = 0; i < lines; i++){
    const sets = ids.map(id => {
      const toks = words(answersByPatient[id][i]).filter(w => !STOPWORDS.has(w));
      return new Set([...ngrams(toks, 1), ...ngrams(toks, 2)]);
    }).filter(s => s.size);
    let sum = 0, n = 0;
    for(let a = 0; a < sets.length; a++) for(let b = a + 1; b < sets.length; b++){ sum += jaccard(sets[a], sets[b]); n++; }
    perLine.push(n ? sum / n : 0);
  }
  const mean = perLine.length ? perLine.reduce((x, y) => x + y, 0) / perLine.length : 0;
  return { mean, perLine };
}

// Four-word phrases that show up in many different patients: template tics.
export function sharedPhrases(answersByPatient, minShare = 0.3, limit = 15){
  const ids = Object.keys(answersByPatient);
  const counts = new Map();
  ids.forEach(id => {
    const seen = new Set();
    answersByPatient[id].forEach(text => ngrams(words(text), 4).forEach(g => seen.add(g)));
    seen.forEach(g => counts.set(g, (counts.get(g) || 0) + 1));
  });
  const min = Math.max(2, Math.ceil(ids.length * minShare));
  return [...counts.entries()].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([phrase, count]) => ({ phrase, patients: count }));
}

export function cosine(a, b){
  let dot = 0, na = 0, nb = 0;
  for(let i = 0; i < a.length; i++){ dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Same idea as crossPatientSimilarity, with meaning instead of words.
export function embeddingSimilarity(vectorsByPatient){
  const ids = Object.keys(vectorsByPatient);
  const lines = Math.max(0, ...ids.map(id => vectorsByPatient[id].length));
  const perLine = [];
  for(let i = 0; i < lines; i++){
    const vs = ids.map(id => vectorsByPatient[id][i]).filter(Boolean);
    let sum = 0, n = 0;
    for(let a = 0; a < vs.length; a++) for(let b = a + 1; b < vs.length; b++){ sum += cosine(vs[a], vs[b]); n++; }
    perLine.push(n ? sum / n : 0);
  }
  return { mean: perLine.length ? perLine.reduce((x, y) => x + y, 0) / perLine.length : 0, perLine };
}

// Shares of the judge's labels across all answers. A label the judge of that
// run did not have yet comes back as null, not as zero.
export function judgeSummary(judgements){
  const all = judgements.flat().filter(Boolean);
  const share = (key, pred) => {
    const known = all.filter(j => key in j);
    return known.length ? known.filter(pred).length / known.length : null;
  };
  return {
    respostas: all.length,
    presente: share('tempo', j => j.tempo === 'presente'),
    passado: share('tempo', j => j.tempo === 'passado'),
    misto: share('tempo', j => j.tempo === 'misto'),
    semReferencia: share('tempo', j => j.tempo === 'sem_referencia'),
    explicaPeloPassado: share('explicaPeloPassado', j => j.explicaPeloPassado),
    fatoConcretoAtual: share('fatoConcretoAtual', j => j.fatoConcretoAtual),
    linguagemPsicologizada: share('linguagemPsicologizada', j => j.linguagemPsicologizada),
    respondeuOutraCoisa: share('respondeuOutraCoisa', j => j.respondeuOutraCoisa),
    esquivouPerguntaDireta: share('esquivouPerguntaDireta', j => j.esquivouPerguntaDireta),
    ligouPassadoAoPresente: share('ligouPassadoAoPresente', j => j.ligouPassadoAoPresente)
  };
}

export function lengthStats(answersByPatient){
  const per = Object.values(answersByPatient).map(list => {
    const lens = list.map(t => words(t).length);
    const m = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
    const sd = Math.sqrt(lens.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, lens.length));
    return { m, cv: m ? sd / m : 0, short: lens.filter(n => n < 15).length, n: lens.length };
  });
  const mean = per.length ? per.reduce((a, p) => a + p.m, 0) / per.length : 0;
  const sd = Math.sqrt(per.reduce((a, p) => a + (p.m - mean) ** 2, 0) / Math.max(1, per.length));
  const total = per.reduce((a, p) => a + p.n, 0);
  return {
    mediaPalavras: mean,
    desvioEntrePacientes: sd,
    variacaoDentroDoPaciente: per.length ? per.reduce((a, p) => a + p.cv, 0) / per.length : 0,
    respostasCurtas: total ? per.reduce((a, p) => a + p.short, 0) / total : 0
  };
}
