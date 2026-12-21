// Character Population Generator - app.js
// Runs deferred after DOM parsing

import { generateStories, generateLife } from './sessionEngine.js';
import { speechProfile, LENGTH_LEVELS, ANSWER_MODES } from './patientDesign.js';
import { buildSessionPatient, personalityDomainSummary as profileDomainSummary, personalityDomainScores as profileDomainScores, functionalSummary as profileFunctionalSummary } from './patientProfile.js';
import { OPENING_MODES, RAPPORT_INITIAL } from './prompts/chatPrompt.js';
import { getSessionMinutes, setSessionMinutes, clampSessionMinutes } from './settings.js';
import { generateContent, responseText, getGeminiApiKey, setGeminiApiKey } from './gemini.js';
import { initPatientsView } from './patients.js';
import { readCase, writeCase, caseKey } from './chatFollowUp.js';
import { pickAge, pickWeighted as demoPickWeighted, pickEducation, pickSocioeconomic, occupationWeights, sampleInsightLevel } from './demographics.js';

// Trait definitions are loaded from the JSON data files before the app starts.
const [personalityTraits, functionalTraits, names, occupations, hobbies, sexualOrientations, physicalHealthOptions, hereditaryTendencies, communicationStyles, communicationRegions, reasonsForFirstVisit, categoricalDefaults, demographics, occupationEducation] = await Promise.all([
  fetch('data/personality.json').then(response => response.json()),
  fetch('data/functionality.json').then(response => response.json()),
  fetch('data/names.json').then(response => response.json()),
  fetch('data/occupation.json').then(response => response.json()),
  fetch('data/hobby.json').then(response => response.json()),
  fetch('data/sexualOrientation.json').then(response => response.json()),
  fetch('data/physicalHealth.json').then(response => response.json()),
  fetch('data/hereditaryPsychopathologyTendencies.json').then(response => response.json()),
  fetch('data/communicationStyle.json').then(response => response.json()),
  fetch('data/communicationRegion.json').then(response => response.json()),
  fetch('data/reasonForFirstVisit.json').then(response => response.json()),
  fetch('data/categoricalProbabilities.json').then(response => response.json()),
  fetch('data/demographics.json').then(response => response.json()),
  fetch('data/occupationEducation.json').then(response => response.json())
]);
const personalityFacets = personalityTraits.flatMap(trait => trait.facets.map(facet => facet.key));
// Neuroticism facets run in the opposite direction from the other four domains: higher N
// means more anxiety/hostility/depression/vulnerability, which is the "negative" pole, while
// higher E/O/A/C is generally the "positive" pole. The Trend slider is meant to skew the whole
// generated personality toward more positive (+1) or more negative (-1); applied uniformly it
// would push Neuroticism the wrong way (positive trend making people MORE anxious). So we
// invert the trend's direction specifically for Neuroticism facets when sampling them.
const neuroticismFacetKeys = new Set((personalityTraits.find(trait => trait.key === 'N') || {facets:[]}).facets.map(facet => facet.key));
const functionalVars = functionalTraits.map(trait => trait.key);
const allVars = [...personalityFacets, ...functionalVars];
const ageRanges = Object.keys(occupations);
const nameOptions = {
  male: names.male.firstNames.flatMap(firstName => names.male.surnames.map(surname => `${firstName} ${surname}`)),
  female: names.female.firstNames.flatMap(firstName => names.female.surnames.map(surname => `${firstName} ${surname}`))
};
const genderKeyMap = { 'Masculino': 'male', 'Feminino': 'female' };
const categoricalTraits = {
  gender: ['Masculino', 'Feminino'],
  ageRange: ageRanges,
  sexualOrientation: sexualOrientations,
  physicalHealth: physicalHealthOptions,
  hereditaryPsychopathologyTendencies: hereditaryTendencies,
  communicationStyle: communicationStyles,
  communicationRegion: communicationRegions,
  reasonForFirstVisit: reasonsForFirstVisit,
  hobby: hobbies,
  occupation: [...new Set(Object.values(occupations).flat())]
};
function normalizedProbabilities(values, defaults = {}){
  const probabilities = Object.fromEntries(values.map(value => [value, Math.max(0, Number(defaults[value]) || 0)]));
  const total = Object.values(probabilities).reduce((sum, value) => sum + value, 0);
  if(total > 0) return Object.fromEntries(Object.entries(probabilities).map(([value, probability]) => [value, +(probability / total * 100).toFixed(2)]));
  return Object.fromEntries(values.map(value => [value, +(100 / values.length).toFixed(2)]));
}

const categoricalProbabilities = Object.fromEntries(Object.entries(categoricalTraits).map(([key, values]) => [
  key,
  normalizedProbabilities(values, categoricalDefaults[key])
]));

// Default six-block probabilities
let blockProbs = [2.5,13.5,34,34,13.5,2.5];
const blocks = [0,1.6667,3.3333,5.0,6.6667,8.3333,10.0];

const state = {characters:[]};

// UI: replace block inputs with variability/trend sliders per trait category
const probInputs = document.getElementById('probInputs');
let personalityVariability = 2.0; // 0.2..2.0
let personalityTrend = 0.0; // -1..1 (negative -> toward 0, positive -> toward 10)
let functionalVariability = 2.0;
let functionalTrend = 0.0;

function createLabeledSlider(container, id, labelText, min, max, step, value, oninput){
  const row = document.createElement('div'); row.className='prob-row';
  const lbl = document.createElement('label'); lbl.textContent = labelText;
  const valSpan = document.createElement('span'); valSpan.style.marginLeft='8px'; valSpan.id = id+'Val'; valSpan.textContent = String(value);
  const inp = document.createElement('input'); inp.type='range'; inp.min=min; inp.max=max; inp.step=step; inp.value=value; inp.id=id;
  inp.addEventListener('input',(ev)=>{ valSpan.textContent = ev.target.value; if(oninput) oninput(parseFloat(ev.target.value)); });
  row.appendChild(lbl); row.appendChild(inp); row.appendChild(valSpan);
  container.appendChild(row);
  return inp;
}

const categoricalSources = categoricalDefaults.sources || {};

const categoricalModal = document.createElement('div');
categoricalModal.className = 'categorical-modal-backdrop';
categoricalModal.hidden = true;
categoricalModal.innerHTML = '<section class="categorical-modal" role="dialog" aria-modal="true" aria-labelledby="categoricalModalTitle"><div class="categorical-modal-header"><div class="categorical-modal-heading"><h2 id="categoricalModalTitle"></h2><a class="categorical-modal-source" href="#" target="_blank" rel="noopener noreferrer" title="fonte" aria-label="Fonte da probabilidade"><i data-lucide="info" aria-hidden="true"></i></a></div><button class="modal-close categorical-modal-close" type="button" aria-label="Fechar probabilidades do traço"><i data-lucide="x" aria-hidden="true"></i></button></div><div class="categorical-modal-content"></div></section>';
document.body.appendChild(categoricalModal);
const categoricalModalTitle = categoricalModal.querySelector('#categoricalModalTitle');
const categoricalModalSource = categoricalModal.querySelector('.categorical-modal-source');
const categoricalModalContent = categoricalModal.querySelector('.categorical-modal-content');
let activeCategoricalGroup = null;
let activeCategoricalOptions = null;

function closeCategoricalModal(){
  if(activeCategoricalGroup && activeCategoricalOptions){
    activeCategoricalOptions.hidden = true;
    activeCategoricalGroup.appendChild(activeCategoricalOptions);
  }
  activeCategoricalGroup = null;
  activeCategoricalOptions = null;
  categoricalModal.hidden = true;
  document.body.classList.remove('modal-open');
}

function openCategoricalModal(group, label, options, traitKey){
  if(activeCategoricalOptions) closeCategoricalModal();
  activeCategoricalGroup = group;
  activeCategoricalOptions = options;
  options.hidden = false;
  categoricalModalTitle.textContent = `Probabilidades de ${label}`;
  const source = categoricalSources[traitKey];
  if(source){
    categoricalModalSource.href = source.url;
    categoricalModalSource.title = 'fonte';
    categoricalModalSource.setAttribute('aria-label', `Fonte da probabilidade: ${source.label}`);
    categoricalModalSource.hidden = false;
  } else {
    categoricalModalSource.hidden = true;
  }
  categoricalModalContent.appendChild(options);
  categoricalModal.hidden = false;
  document.body.classList.add('modal-open');
  if(window.lucide) window.lucide.createIcons();
}

function updateCategoricalProbability(traitKey, changedValue, changedProbability, options){
  const probabilities = categoricalProbabilities[traitKey];
  const otherValues = Object.keys(probabilities).filter(value => value !== changedValue);
  const nextProbability = Math.max(0, Math.min(100, changedProbability));
  probabilities[changedValue] = nextProbability;
  const remaining = 100 - nextProbability;
  const otherTotal = otherValues.reduce((sum, value) => sum + probabilities[value], 0);
  if(otherTotal > 0){
    otherValues.forEach(value => { probabilities[value] = +(probabilities[value] / otherTotal * remaining).toFixed(2); });
  } else {
    otherValues.forEach(value => { probabilities[value] = otherValues.length ? +(remaining / otherValues.length).toFixed(2) : 0; });
  }
  const displayedTotal = Object.values(probabilities).reduce((sum, value) => sum + value, 0);
  const correction = +(100 - displayedTotal).toFixed(2);
  if(otherValues.length) probabilities[otherValues[otherValues.length - 1]] = +(probabilities[otherValues[otherValues.length - 1]] + correction).toFixed(2);
  options.querySelectorAll('input[type="range"]').forEach(input => {
    const value = input.dataset.option;
    input.value = probabilities[value];
    input.nextElementSibling.textContent = `${probabilities[value].toFixed(2)}%`;
  });
  if(state.characters.length && state.generated) generatePopulation(state.characters.length);
}

const categoricalTraitLabels = {
  gender: 'Gênero',
  ageRange: 'Faixa etária',
  sexualOrientation: 'Orientação sexual',
  physicalHealth: 'Saúde física',
  hereditaryPsychopathologyTendencies: 'Tendências de psicopatologia hereditária',
  communicationStyle: 'Estilo de comunicação',
  communicationRegion: 'Região de comunicação',
  reasonForFirstVisit: 'Motivo da primeira consulta',
  hobby: 'Hobby',
  occupation: 'Ocupação'
};

function createProbabilityControls(container, traitKey, values){
  const group = document.createElement('div');
  group.className = 'categorical-group';
  const label = categoricalTraitLabels[traitKey] || traitKey;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'categorical-trigger';
  trigger.textContent = label;
  const options = document.createElement('div');
  options.className = 'categorical-options';
  options.hidden = true;
  values.forEach((value, index) => {
    const input = createLabeledSlider(options, `${traitKey}-${index}`, value, 0, 100, 0.1, categoricalProbabilities[traitKey][value], (probability) => updateCategoricalProbability(traitKey, value, probability, options));
    input.dataset.option = value;
    input.nextElementSibling.textContent = `${categoricalProbabilities[traitKey][value].toFixed(2)}%`;
  });
  trigger.addEventListener('click', () => openCategoricalModal(group, label, options, traitKey));
  group.appendChild(trigger);
  container.appendChild(group);
}

// Clear any existing
probInputs.innerHTML = '';
const fGroup = document.createElement('div'); fGroup.className='prob-group'; fGroup.style.marginTop='6px'; fGroup.innerHTML = '<em>Funcionalidade</em>';
probInputs.appendChild(fGroup);
createLabeledSlider(fGroup, 'functionalVariability', 'Variabilidade', 0.2, 6.0, 0.1, functionalVariability, (v)=>{ functionalVariability = v; if(state.characters.length && state.generated) generatePopulation(state.characters.length); });
createLabeledSlider(fGroup, 'functionalTrend', 'Tendência', -1.0, 1.0, 0.05, functionalTrend, (v)=>{ functionalTrend = v; if(state.characters.length && state.generated) generatePopulation(state.characters.length); });

const pGroup = document.createElement('div'); pGroup.className='prob-group'; pGroup.style.marginTop='6px'; pGroup.innerHTML = '<em>Personalidade</em>';
probInputs.appendChild(pGroup);
createLabeledSlider(pGroup, 'personalityVariability', 'Variabilidade', 0.2, 6.0, 0.1, personalityVariability, (v)=>{ personalityVariability = v; if(state.characters.length && state.generated) generatePopulation(state.characters.length); });
createLabeledSlider(pGroup, 'personalityTrend', 'Tendência', -1.0, 1.0, 0.05, personalityTrend, (v)=>{ personalityTrend = v; if(state.characters.length && state.generated) generatePopulation(state.characters.length); });

const categoricalGroup = document.createElement('div');
categoricalGroup.className = 'prob-group categorical-controls';
categoricalGroup.innerHTML = '<em>Traços categóricos</em>';
probInputs.appendChild(categoricalGroup);
Object.entries(categoricalTraits).forEach(([traitKey, values]) => createProbabilityControls(categoricalGroup, traitKey, values));

function applyVarTrend(value, variability, trend, invert){
  // variability: scale distance from center (5)
  let v = 5 + (value - 5) * variability;
  // trend: mix toward 0 or 10. For inverted facets (Neuroticism) the trend direction is
  // flipped, so a positive ("more positive personality") trend still pushes Neuroticism
  // toward 0 instead of 10, and a negative trend pushes it toward 10 instead of 0.
  const t = Math.max(-1, Math.min(1, trend)) * (invert ? -1 : 1);
  const mix = Math.abs(t);
  if(mix>0){
    const target = t>0 ? 10 : 0;
    v = v * (1 - mix) + target * mix;
  }
  v = Math.max(0, Math.min(10, v));
  return +v.toFixed(2);
}

function normalizeProbs(){
  let s = blockProbs.reduce((a,b)=>a+b,0);
  if(s<=0) s = 1;
  blockProbs = blockProbs.map(v=>+(v/s*100).toFixed(4));
  document.querySelectorAll('#scoreProbability-0, #scoreProbability-1, #scoreProbability-2, #scoreProbability-3, #scoreProbability-4, #scoreProbability-5').forEach((el,i)=>el.value=blockProbs[i]);
}

function pickBlockIndex(){
  const r = Math.random()*100; let cum=0;
  for(let i=0;i<blockProbs.length;i++){ cum+=blockProbs[i]; if(r<=cum) return i; }
  return blockProbs.length-1;
}

function sampleFromBlock(i){
  const lo = blocks[i]; const hi = blocks[i+1];
  const val = lo + Math.random()*(hi - lo);
  return +val.toFixed(2);
}

function pickWeighted(values, probabilities){
  const weightedValues = values.map(value => ({value, weight: Math.max(0, probabilities[value] || 0)}));
  const total = weightedValues.reduce((sum, item) => sum + item.weight, 0);
  if(total <= 0) return values[Math.floor(Math.random() * values.length)];
  let cursor = Math.random() * total;
  for(const item of weightedValues){
    cursor -= item.weight;
    if(cursor <= 0) return item.value;
  }
  return weightedValues[weightedValues.length - 1].value;
}

function pickTrait(traitKey){
  return pickWeighted(categoricalTraits[traitKey], categoricalProbabilities[traitKey]);
}

function pickName(gender){
  const key = genderKeyMap[gender] || gender.toLowerCase();
  return pickWeighted(nameOptions[key], Object.fromEntries(nameOptions[key].map(name => [name, 1])));
}

// Character story generation (Gemini) ---------------------------------------
const storyCategoryLabels = {
  infancia: 'Infância',
  relacionamentos: 'Relacionamentos',
  cotidiano: 'Cotidiano',
  motivo_consulta: 'Motivo da consulta',
  nucleo_oculto: 'Núcleo oculto'
};
const disclosureLabels = { facil: 'Fácil', moderado: 'Moderado', reservado: 'Reservado' };

const personalityDomainSummary = p => profileDomainSummary(personalityTraits, p);
const personalityDomainScores = p => profileDomainScores(personalityTraits, p);
const functionalSummary = f => profileFunctionalSummary(functionalTraits, f);

function promptProfile(ch){
  return { ...ch, personalitySummary: personalityDomainSummary(ch.personality), functionalSummary: functionalSummary(ch.functional) };
}

function fetchGeneratedStories(ch){
  return generateStories(generateContent, promptProfile(ch));
}

// The present-life layer needs the stories, so it always comes after them.
function fetchGeneratedLife(ch){
  return generateLife(generateContent, promptProfile(ch));
}

// Patient chat handoff ------------------------------------------------------
// The chat runs in its own tab and must never see the rest of the population,
// so only this one character's data is written to the session entry it reads.
// `targetWindow` lets a caller open the tab synchronously on click (so popup
// blockers allow it) and only point it at the chat once the case is ready.
function openChatTab(ch, targetWindow = null){
  if(!ch.stories || !ch.stories.length) return;
  // The chat tab has no settings UI, so the key must be configured here first.
  if(!getGeminiApiKey()){ if(targetWindow) targetWindow.close(); openSettingsModal('apiKey'); return; }
  const sessionId = `${ch.id}-${Date.now()}`;
  const patient = buildSessionPatient(ch, {
    personalityTraits, functionalTraits,
    // Drawn per session, so reopening the same patient gives a different opening.
    openingMode: OPENING_MODES[Math.floor(Math.random() * OPENING_MODES.length)].key,
    durationMinutes: getSessionMinutes()
  });
  try {
    localStorage.setItem(`chatSession:${sessionId}`, JSON.stringify(patient));
  } catch(e){
    if(targetWindow) targetWindow.close();
    alert('Não foi possível abrir a conversa: armazenamento do navegador indisponível.');
    return;
  }
  // A new first session starts (or restarts) the case.
  writeCase({ characterId: ch.id, current: sessionId, sessions: [{ numero: 1, sessionId }], updatedAt: new Date().toISOString() });
  navigateTo(`chat.html?session=${encodeURIComponent(sessionId)}`, targetWindow);
}

function navigateTo(url, targetWindow){
  if(targetWindow){
    targetWindow.opener = null;
    targetWindow.location.href = url;
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

// Waiting room "Atender": prepares the case (stories) when needed, then opens
// the session. Throws so the card can show what went wrong.
async function attendPatient(ch){
  if(!getGeminiApiKey()){ openSettingsModal('apiKey'); return; }
  // A case in progress continues where it is: its current session.
  const record = readCase(ch.id);
  if(record && record.current && localStorage.getItem(`chatSession:${record.current}`)){
    navigateTo(`chat.html?session=${encodeURIComponent(record.current)}`, null);
    return;
  }
  const ready = ch.stories && ch.stories.length && ch.life;
  const tab = window.open('', '_blank');
  if(!tab) throw new Error('o navegador bloqueou a nova aba. Permita pop-ups para este site.');
  if(!ready){
    try {
      tab.document.title = 'Preparando paciente';
      tab.document.body.innerHTML = '<p style="font:16px system-ui,sans-serif;color:#4c5c63;margin:40px">Preparando o paciente para a sessão…</p>';
    } catch(e){ /* cross-origin blank page: nothing to show */ }
    try {
      if(!ch.stories || !ch.stories.length) ch.stories = await fetchGeneratedStories(ch);
      // Patients prepared before the present-life layer get it now.
      if(!ch.life) ch.life = await fetchGeneratedLife(ch);
    } catch(err){
      tab.close();
      throw err;
    }
    savePopulation();
  }
  openChatTab(ch, tab);
}

// Neuroticism facets are scored so that higher = more anxiety, hostility, depression,
// self-consciousness, impulsiveness and vulnerability - the opposite valence of the other
// four domains, where higher is generally the more adaptive pole (e.g. more trust, more
// competence). Averaging all 30 facets flat would let a highly neurotic character drag the
// score up instead of down. Instead we average domain-level scores and invert Neuroticism
// into Emotional Stability (10 - N) first, which is the standard way to fold it into an
// overall "positive personality" index.
function personalityPositiveIndex(p){
  const domainAverages = personalityTraits.map(trait => {
    const values = trait.facets.map(facet => p[facet.key]);
    const domainAvg = values.reduce((a,b)=>a+b,0) / values.length;
    return trait.key === 'N' ? 10 - domainAvg : domainAvg;
  });
  return +(domainAverages.reduce((a,b)=>a+b,0) / domainAverages.length).toFixed(4);
}

function genCharacter(idNum){
  const id = 'CHAR-'+String(idNum).padStart(6,'0');
  const p = {};
  const f = {};
  personalityFacets.forEach(name=>{ const raw = sampleFromBlock(pickBlockIndex()); p[name]=applyVarTrend(raw, personalityVariability, personalityTrend, neuroticismFacetKeys.has(name)); });
  functionalVars.forEach(name=>{ const raw = sampleFromBlock(pickBlockIndex()); f[name]=applyVarTrend(raw, functionalVariability, functionalTrend); });
  const gender = pickTrait('gender');
  const ageRange = pickTrait('ageRange');
  const age = pickAge(ageRange, demographics.ageBounds);
  const education = pickEducation(ageRange, demographics.education);
  const socioeconomic = pickSocioeconomic(education, demographics.socioeconomic);
  const occupationPool = occupations[ageRange];
  const occWeights = occupationWeights(occupationPool, education, occupationEducation, categoricalProbabilities.occupation);
  const pAvg = personalityPositiveIndex(p);
  const fAvg = +(Object.values(f).reduce((a,b)=>a+b,0)/functionalVars.length).toFixed(4);
  const insight_level = sampleInsightLevel();
  return {id, name: pickName(gender), gender, ageRange, age, education, socioeconomic, occupation: pickWeighted(occupationPool, occWeights), hobby: pickTrait('hobby'), sexualOrientation: pickTrait('sexualOrientation'), physicalHealth: pickTrait('physicalHealth'), hereditaryPsychopathologyTendencies: pickTrait('hereditaryPsychopathologyTendencies'), communicationStyle: pickTrait('communicationStyle'), communicationRegion: pickTrait('communicationRegion'), reasonForFirstVisit: pickTrait('reasonForFirstVisit'), personality:p, functional:f, personalityAvg:pAvg, functionalAvg:fAvg, insight_level, rapport:RAPPORT_INITIAL};
}

// Characters that already have stories are kept in place: their case has been
// prepared (and maybe attended), so regenerating should not throw that away.
function generatePopulation(n){
  const previous = state.characters;
  state.characters = [];
  for(let i=1;i<=n;i++){
    const kept = previous[i-1];
    state.characters.push(kept && kept.stories && kept.stories.length ? kept : genCharacter(i));
  }
  state.generated = true;
  renderAll();
}

// Population persistence ----------------------------------------------------
// Kept in localStorage so the waiting room survives a reload, stories included.
const POPULATION_KEY = 'population:v1';
let saveHandle = null;
function savePopulation(){
  clearTimeout(saveHandle);
  saveHandle = setTimeout(() => {
    try {
      const clean = state.characters.map(({ storiesLoading, storiesError, ...ch }) => ch);
      localStorage.setItem(POPULATION_KEY, JSON.stringify({ generated: !!state.generated, characters: clean }));
    } catch(e){ /* storage full or unavailable: the population lives only in memory */ }
  }, 250);
}
function loadPopulation(){
  try {
    const saved = JSON.parse(localStorage.getItem(POPULATION_KEY) || 'null');
    if(saved && Array.isArray(saved.characters) && saved.characters.length) return saved;
  } catch(e){ /* corrupt entry: start fresh */ }
  return null;
}

// SVG helpers
const scatterSVG = document.getElementById('scatterPlot');
const generatorView = document.getElementById('view-gerador');
let patientsView = null; // set once the waiting room is initialised
// Zoom state applied to points group only
let pointsGroup = null;
let pointSize = 4; // visible point radius (configurable)
let selectedIdx = null;
const tooltip = document.getElementById('tooltip');

function clearSVG(svg){ while(svg.firstChild) svg.removeChild(svg.firstChild); }

function renderScatter2D(svg){
  clearSVG(svg);
  // use rendered size so the plot fits the screen without scrolling
  const rect = svg.getBoundingClientRect();
  const W = rect.width; const H = rect.height; const margin=56;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

  // draw axes
  const gAxes = document.createElementNS('http://www.w3.org/2000/svg','g');
  gAxes.classList.add('axes-group');
  const axisX = document.createElementNS('http://www.w3.org/2000/svg','line');
  axisX.setAttribute('x1',margin); axisX.setAttribute('x2',W-margin);
  axisX.setAttribute('y1',H-margin); axisX.setAttribute('y2',H-margin); axisX.classList.add('axis-line'); gAxes.appendChild(axisX);
  const axisY = document.createElementNS('http://www.w3.org/2000/svg','line');
  axisY.setAttribute('x1',margin); axisY.setAttribute('x2',margin);
  axisY.setAttribute('y1',margin); axisY.setAttribute('y2',H-margin); axisY.classList.add('axis-line'); gAxes.appendChild(axisY);

  // ticks and labels for X (0..10)
  for(let t=0;t<=10;t+=1){
    const x = margin + (t/10)*(W - 2*margin);
    const tick = document.createElementNS('http://www.w3.org/2000/svg','line');
    tick.setAttribute('x1',x); tick.setAttribute('x2',x); tick.setAttribute('y1',H-margin); tick.setAttribute('y2',H-margin+6); tick.classList.add('axis-line'); gAxes.appendChild(tick);
    const txt = document.createElementNS('http://www.w3.org/2000/svg','text');
    txt.setAttribute('x',x); txt.setAttribute('y',H-margin+20); txt.setAttribute('text-anchor','middle'); txt.classList.add('tick-text','x-tick-text'); txt.dataset.t = t; txt.textContent = String(t);
    gAxes.appendChild(txt);
  }
  // ticks and labels for Y (0..10)
  for(let t=0;t<=10;t+=1){
    const y = margin + (1 - t/10)*(H - 2*margin);
    const tick = document.createElementNS('http://www.w3.org/2000/svg','line');
    tick.setAttribute('x1',margin-6); tick.setAttribute('x2',margin); tick.setAttribute('y1',y); tick.setAttribute('y2',y); tick.classList.add('axis-line'); gAxes.appendChild(tick);
    const txt = document.createElementNS('http://www.w3.org/2000/svg','text');
    txt.setAttribute('x',margin-10); txt.setAttribute('y',y+4); txt.setAttribute('text-anchor','end'); txt.classList.add('tick-text','y-tick-text'); txt.dataset.t = t; txt.textContent = String(t);
    gAxes.appendChild(txt);
  }

  // axis labels
  const xLabel = document.createElementNS('http://www.w3.org/2000/svg','text'); xLabel.setAttribute('x',W/2); xLabel.setAttribute('y',H-6); xLabel.setAttribute('text-anchor','middle'); xLabel.classList.add('tick-text'); xLabel.textContent='Personalidade'; gAxes.appendChild(xLabel);
  const yLabel = document.createElementNS('http://www.w3.org/2000/svg','text'); yLabel.setAttribute('x',14); yLabel.setAttribute('y',H/2); yLabel.setAttribute('transform',`rotate(-90 14 ${H/2})`); yLabel.setAttribute('text-anchor','middle'); yLabel.classList.add('tick-text'); yLabel.textContent='Funcionalidade'; gAxes.appendChild(yLabel);
  svg.setAttribute('aria-label', 'Gráfico de personalidade por funcionalidade');

  // append axes group first so it stays static
  svg.appendChild(gAxes);

  // create or replace points group and append points into it
  pointsGroup = document.createElementNS('http://www.w3.org/2000/svg','g');
  pointsGroup.classList.add('points-group');
  state.characters.forEach((ch,idx)=>{
    const x = margin + (ch.personalityAvg/10)*(W - 2*margin);
    const y = margin + (1 - ch.functionalAvg/10)*(H - 2*margin);
    const c = document.createElementNS('http://www.w3.org/2000/svg','circle');
    c.setAttribute('cx',x); c.setAttribute('cy',y); c.setAttribute('r', pointSize);
    c.dataset.idx = idx;
    // Colour comes from the stylesheet (.points-group .point).
    c.setAttribute('class','point');
    c.style.cursor='pointer';
    c.addEventListener('mousemove', (ev)=>{ showTooltip(ev, ch.id); });
    c.addEventListener('mouseout', ()=>{ hideTooltip(); });
    c.addEventListener('click', ()=>{ selectedIdx = idx; showProfile(ch); highlightSelected(pointsGroup, idx); });
    pointsGroup.appendChild(c);
  });
  svg.appendChild(pointsGroup);
}

function highlightSelected(container, idx){
  // container should be the points group or svg; normalize
  const group = container && container.querySelector ? (container.querySelector('.points-group') || container) : pointsGroup;
  if(!group) return;
  Array.from(group.querySelectorAll('circle')).forEach((el,i)=>{
    if(i===idx){ el.classList.add('selected'); el.setAttribute('r', Math.max(pointSize*2, pointSize+2)); }
    else { el.classList.remove('selected'); el.setAttribute('r', pointSize); }
  });
}

function showTooltip(ev, text){
  tooltip.style.display='block'; tooltip.textContent = text;
  const pad=8; const x = ev.clientX + pad; const y = ev.clientY + pad;
  tooltip.style.left = x+'px'; tooltip.style.top = y+'px';
}
function hideTooltip(){ tooltip.style.display='none'; }

let currentProfileCharacter = null;

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Teacher's view of the present-life layer, including the answer key.
function speechHtml(ch){
  const sp = speechProfile(ch);
  const level = LENGTH_LEVELS.find(l => l.key === sp.length);
  return `<h3>Jeito de falar (sorteado)</h3><dl class="life-list">
    <div class="life-row"><dt>Tamanho das falas</dt><dd>${level.label} (${level.min} a ${level.max} palavras)</dd></div>
    <div class="life-row"><dt>Organização da fala</dt><dd>${Math.round(sp.coherence * 100)}%</dd></div>
    <div class="life-row"><dt>Jeitos de responder</dt><dd>${sp.modes.map(k => ANSWER_MODES[k].label).join('; ')}</dd></div>
    <div class="life-row"><dt>Palavras frequentes</dt><dd>${sp.tics.join(', ')}</dd></div>
  </dl>`;
}

function lifeSectionHtml(life, ch){
  const people = list => (list || []).map(p => `${escapeHtml(p.nome)} (${escapeHtml(p.relacao)}${p.idade ? `, ${p.idade}` : ''}): ${escapeHtml(p.comoEsta)}`).join('<br>');
  const row = (label, value) => value ? `<div class="life-row"><dt>${label}</dt><dd>${value}</dd></div>` : '';
  return `<section class="profile-section life-section"><h3>Vida atual</h3><dl class="life-list">
    ${row('Em casa', people(life.casa) || 'Mora sozinho(a)')}
    ${row('Fora de casa', people(life.pessoasForaDeCasa))}
    ${row('Rotina', escapeHtml(life.rotina))}
    ${row('Trabalho', escapeHtml(life.trabalho))}
    ${row('Dinheiro', escapeHtml(life.dinheiro))}
    ${row('Saúde e hábitos', escapeHtml(life.saude))}
    ${row('Situações em aberto', (life.situacoesEmAberto || []).map(x => `<b>${escapeHtml(x.titulo)}</b>: ${escapeHtml(x.detalhe)} <i>(${escapeHtml(x.comoVe)})</i>`).join('<br>'))}
    ${row('Incidentes recentes', (life.incidentesRecentes || []).map(escapeHtml).join('; '))}
    ${row('Teoria do paciente', escapeHtml(life.teoriaLeiga))}
    ${row('Como chegou', escapeHtml(life.motivoDaBusca))}
    ${row('Expectativa', escapeHtml(life.expectativa))}
    ${row('Evita falar de', (life.assuntosQueEvita || []).map(escapeHtml).join('; '))}
    ${row('Ponto cego (gabarito)', escapeHtml(life.pontoCego))}
  </dl>${life.conceituacao ? `<h3>Conceituação cognitiva (gabarito)</h3><dl class="life-list">
    ${row('Crença central', escapeHtml(life.conceituacao.crencaCentral))}
    ${row('Origem', escapeHtml(life.conceituacao.origem))}
    ${row('Regras', (life.conceituacao.regras || []).map(escapeHtml).join('<br>'))}
    ${row('Estratégias', (life.conceituacao.estrategias || []).map(escapeHtml).join('<br>'))}
    ${row('Pensamentos automáticos', (life.conceituacao.pensamentosAutomaticos || []).map(escapeHtml).join('<br>'))}
    ${row('Onde aparece hoje', (life.conceituacao.comoApareceHoje || []).map(escapeHtml).join('<br>'))}
  </dl>` : ''}${speechHtml(ch)}</section>`;
}

function showProfile(ch){
  currentProfileCharacter = ch;
  const profileDiv = document.getElementById('profile');
  const profileModal = document.getElementById('profileModal');
  document.getElementById('profileModalTitle').textContent = ch.id;
  const insightBand = (() => {
    const insight = ch.insight_level || 0.5;
    if(insight < 0.4) return 'Baixa';
    if(insight < 0.7) return 'Média';
    return 'Alta';
  })();
  let html = `<div class="profile-summary"><div><span class="profile-label">Nome</span><strong>${ch.name}</strong></div><div><span class="profile-label">Gênero</span><strong>${ch.gender}</strong></div><div><span class="profile-label">Faixa etária</span><strong>${ch.ageRange}</strong></div><div><span class="profile-label">Idade</span><strong>${ch.age || '-'} anos</strong></div><div><span class="profile-label">Escolaridade</span><strong>${ch.education || '-'}</strong></div><div><span class="profile-label">Nível socioeconômico</span><strong>${ch.socioeconomic || '-'}</strong></div><div><span class="profile-label">Ocupação</span><strong>${ch.occupation}</strong></div><div><span class="profile-label">Hobby</span><strong>${ch.hobby}</strong></div><div><span class="profile-label">Orientação sexual</span><strong>${ch.sexualOrientation}</strong></div><div><span class="profile-label">Saúde física</span><strong>${ch.physicalHealth}</strong></div><div><span class="profile-label">Tendência de psicopatologia hereditária</span><strong>${ch.hereditaryPsychopathologyTendencies}</strong></div><div><span class="profile-label">Estilo de comunicação</span><strong>${ch.communicationStyle}</strong></div><div><span class="profile-label">Região de comunicação</span><strong>${ch.communicationRegion}</strong></div><div><span class="profile-label">Motivo da primeira consulta</span><strong>${ch.reasonForFirstVisit}</strong></div><div><span class="profile-label">Média de personalidade</span><strong>${ch.personalityAvg.toFixed(4)}</strong></div><div><span class="profile-label">Média de funcionalidade</span><strong>${ch.functionalAvg.toFixed(4)}</strong></div><div><span class="profile-label">Autoconsciência (Insight)</span><strong>${insightBand} (${((ch.insight_level || 0.5) * 100).toFixed(0)}%)</strong></div></div>`;
  html += '<section class="profile-section"><h3>Funcionalidade</h3><div class="functional-grid">';
  functionalTraits.forEach(trait => html += `<div class="profile-value"><span>${trait.name}<small>${trait.key}</small></span><strong>${ch.functional[trait.key].toFixed(2)}</strong></div>`);
  html += '</div></section><section class="profile-section"><h3>Personalidade</h3><div class="profile-grid">';
  personalityTraits.forEach(trait=>{
    html += `<div class="profile-trait"><h4>${trait.name}</h4>`;
    trait.facets.forEach(facet=>{
      const v = ch.personality[facet.key];
      html += `<div class="profile-value"><span>${facet.key} <small>${facet.name}</small></span><strong>${v.toFixed(2)}</strong></div>`;
    });
    html += '</div>';
  });
  html += '</div></section>';
  html += '<section class="profile-section stories-section" id="storiesSection"><h3>Histórias</h3>';
  if(ch.storiesError){
    html += `<p class="small stories-error">${ch.storiesError}</p><button type="button" class="secondary-button" id="retryStoriesBtn">Tentar novamente</button>`;
  } else if(ch.storiesLoading){
    html += '<p class="small stories-loading"><i data-lucide="loader-2" class="spinner" aria-hidden="true"></i> Gerando histórias com Gemini...</p>';
  } else if(ch.stories && ch.stories.length){
    html += '<div class="stories-grid">';
    ch.stories.forEach(story => {
      const catLabel = storyCategoryLabels[story.category] || story.category || '';
      const discLabel = disclosureLabels[story.disclosure] || story.disclosure || '';
      const lockIcon = story.disclosure === 'reservado' ? '<i data-lucide="lock" aria-hidden="true" class="story-lock"></i>' : '';
      html += `<article class="story-card story-${story.category || ''} disclosure-${story.disclosure || ''}"><header><span class="story-category">${catLabel}</span><span class="story-disclosure">${lockIcon}${discLabel}</span></header><h4>${story.title || ''}</h4><p>${story.summary || ''}</p>${story.relatedTrait ? `<footer>${story.relatedTrait}</footer>` : ''}</article>`;
    });
    html += '</div>';
  } else {
    html += '<p class="small">Clique no ícone ao lado do ID do personagem para gerar histórias com o Gemini.</p>';
  }
  html += '</section>';
  if(ch.life) html += lifeSectionHtml(ch.life, ch);
  profileDiv.innerHTML = html;
  profileModal.hidden = false;
  document.body.classList.add('modal-open');
  const retryStoriesBtn = document.getElementById('retryStoriesBtn');
  if(retryStoriesBtn) retryStoriesBtn.addEventListener('click', () => triggerStoryGeneration(ch));
  updateChatButton(ch);
  if(window.lucide) window.lucide.createIcons();
}

// Chatting is only possible once the character has stories to draw on.
function updateChatButton(ch){
  const openChatBtn = document.getElementById('openChatBtn');
  if(!openChatBtn) return;
  const ready = !!(ch.stories && ch.stories.length);
  openChatBtn.disabled = !ready;
  openChatBtn.title = ready ? 'Conversar com o personagem' : 'Gere as histórias do personagem para liberar a conversa';
}

function scrollToStoriesSection(){
  const section = document.getElementById('storiesSection');
  if(section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function triggerStoryGeneration(ch){
  const hasExisting = ch.stories && ch.stories.length;
  if(hasExisting && !confirm('Isso vai substituir as histórias já geradas para este personagem. Continuar?')) return;
  if(!getGeminiApiKey()){ openSettingsModal('apiKey'); return; }
  ch.storiesError = null;
  ch.storiesLoading = true;
  const generateStoriesBtn = document.getElementById('generateStoriesBtn');
  if(generateStoriesBtn) generateStoriesBtn.disabled = true;
  if(currentProfileCharacter === ch){ showProfile(ch); scrollToStoriesSection(); }
  try {
    ch.stories = await fetchGeneratedStories(ch);
    ch.life = await fetchGeneratedLife(ch);
  } catch(err){
    ch.storiesError = (err && err.message) || 'Erro ao gerar histórias.';
  }
  ch.storiesLoading = false;
  if(generateStoriesBtn) generateStoriesBtn.disabled = false;
  if(currentProfileCharacter === ch) showProfile(ch);
  renderAll();
}

// The scatter plot measures its container, so it is only drawn while the
// generator view is visible; switching to that view redraws it.
function renderAll(){
  if(!generatorView.hidden) renderScatter2D(scatterSVG);
  if(patientsView) patientsView.render();
  savePopulation();
}

// CSV Export/Import
function exportCSV(){
  if(!state.characters.length) return alert('Nenhuma população para exportar');
  const header = ['ID do Personagem', 'Nome', 'Gênero', 'Faixa etária', 'Idade', 'Escolaridade', 'Nível socioeconômico', 'Ocupação', 'Hobby', 'Orientação sexual', 'Saúde física', 'Tendência de psicopatologia hereditária', 'Estilo de comunicação', 'Região de comunicação', 'Motivo da primeira consulta', ...personalityFacets, ...functionalVars, 'Média de Personalidade','Média de Funcionalidade', 'Insight (Autoconsciência)'];
  const rows = [header.join(',')];
  state.characters.forEach(ch=>{
    const line = [ch.id, ch.name, ch.gender, ch.ageRange, ch.age || '', ch.education || '', ch.socioeconomic || '', ch.occupation, ch.hobby, ch.sexualOrientation, ch.physicalHealth, ch.hereditaryPsychopathologyTendencies, ch.communicationStyle, ch.communicationRegion, ch.reasonForFirstVisit, ...personalityFacets.map(k=>ch.personality[k].toFixed(4)), ...functionalVars.map(k=>ch.functional[k].toFixed(4)), ch.personalityAvg.toFixed(4), ch.functionalAvg.toFixed(4), (ch.insight_level || 0.5).toFixed(4)];
    rows.push(line.join(','));
  });
  const blob = new Blob([rows.join('\n')], {type:'text/csv'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download='populacao.csv'; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function importCSVFile(file){
  const reader = new FileReader();
  reader.onload = (ev) => { parseCSV(ev.target.result); };
  reader.readAsText(file);
}

function parseCSV(text){
  const lines = text.split(/\r?\n/).map(l=>l.trim()).filter(l=>l.length>0);
  if(lines.length<2) return alert('O CSV parece estar vazio');
  const header = lines[0].split(',').map(h=>h.trim());
  const indices = {};
  header.forEach((h,i)=>indices[h]=i);
  // validate required columns
  if(indices['ID do Personagem'] === undefined) return alert('O CSV não possui a coluna ID do Personagem');
  // build characters
  const chars = [];
  for(let i=1;i<lines.length;i++){
    const cols = lines[i].split(',');
    const id = cols[indices['ID do Personagem']];
    const p = {}; const f = {};
    let valid=true;
    personalityFacets.forEach(k=>{ if(indices[k]!==undefined) p[k]=parseFloat(cols[indices[k]]); else valid=false; });
    functionalVars.forEach(k=>{ if(indices[k]!==undefined) f[k]=parseFloat(cols[indices[k]]); else valid=false; });
    if(!valid) continue;
    const pAvg = personalityPositiveIndex(p);
    const fAvg = +(Object.values(f).reduce((a,b)=>a+b,0)/functionalVars.length).toFixed(4);
    const ageRange = cols[indices['Faixa etária']] || ageRanges[0];
    const ageStr = cols[indices['Idade']];
    const age = ageStr && /^\d+$/.test(ageStr.trim()) ? parseInt(ageStr.trim()) : null;
    chars.push({
      id,
      name: cols[indices['Nome']] || 'Personagem importado',
      gender: cols[indices['Gênero']] || 'Masculino',
      ageRange,
      age,
      education: cols[indices['Escolaridade']] || 'Médio',
      socioeconomic: cols[indices['Nível socioeconômico']] || 'Classe C',
      occupation: cols[indices['Ocupação']] || occupations[ageRange][0],
      hobby: cols[indices['Hobby']] || hobbies[0],
      sexualOrientation: cols[indices['Orientação sexual']] || sexualOrientations[0],
      physicalHealth: cols[indices['Saúde física']] || physicalHealthOptions[0],
      hereditaryPsychopathologyTendencies: cols[indices['Tendência de psicopatologia hereditária']] || hereditaryTendencies[0],
      communicationStyle: cols[indices['Estilo de comunicação']] || communicationStyles[0],
      communicationRegion: cols[indices['Região de comunicação']] || communicationRegions[0],
      reasonForFirstVisit: cols[indices['Motivo da primeira consulta']] || reasonsForFirstVisit[0],
      personality:p,
      functional:f,
      personalityAvg:pAvg,
      functionalAvg:fAvg,
      rapport:RAPPORT_INITIAL
    });
  }
  if(!chars.length) return alert('Nenhuma linha válida encontrada no CSV');
  state.characters = chars;
  state.generated = false;
  renderAll();
}

// Wire UI
function regenerateFromPopulationInput(){
  const n = parseInt(document.getElementById('popSize').value)||0;
  if(n<=0) return alert('Informe um tamanho de população positivo');
  if(n>1000) return alert('O tamanho da população não pode exceder 1000');
  generatePopulation(n);
}
document.getElementById('popSize').addEventListener('change', regenerateFromPopulationInput);
document.getElementById('exportBtn').addEventListener('click', exportCSV);
document.getElementById('importBtn').addEventListener('click', ()=>document.getElementById('importFile').click());
document.getElementById('importFile').addEventListener('change', (ev)=>{ const f = ev.target.files[0]; if(f) importCSVFile(f); });

// Point size slider wiring
const sizeSlider = document.getElementById('pointSizeSlider');
const sizeVal = document.getElementById('pointSizeVal');
if(sizeSlider){
  sizeSlider.addEventListener('input', (ev)=>{
    pointSize = parseFloat(ev.target.value) || 2;
    sizeVal.textContent = pointSize;
    // update existing points without full re-render
    if(pointsGroup){
      Array.from(pointsGroup.querySelectorAll('circle')).forEach((el)=>{
        if(el.classList.contains('selected')) el.setAttribute('r', Math.max(pointSize*2, pointSize+2));
        else el.setAttribute('r', pointSize);
      });
    }
  });
}

// Character profile modal
const profileModal = document.getElementById('profileModal');
const closeProfileBtn = document.getElementById('closeProfileBtn');
function closeProfile(){
  profileModal.hidden = true;
  document.body.classList.remove('modal-open');
}
closeProfileBtn.addEventListener('click', closeProfile);
profileModal.addEventListener('click', (ev)=>{ if(ev.target === profileModal) closeProfile(); });
window.addEventListener('keydown', (ev)=>{ if(ev.key === 'Escape' && !profileModal.hidden) closeProfile(); });
categoricalModal.querySelector('.categorical-modal-close').addEventListener('click', closeCategoricalModal);
categoricalModal.addEventListener('click', (ev)=>{ if(ev.target === categoricalModal) closeCategoricalModal(); });
window.addEventListener('keydown', (ev)=>{ if(ev.key === 'Escape' && !categoricalModal.hidden) closeCategoricalModal(); });

// Settings modal - a menu that swaps its body for the chosen sub-panel.
const settingsModal = document.getElementById('settingsModal');
const settingsMenu = document.getElementById('settingsMenu');
const settingsBackBtn = document.getElementById('settingsBackBtn');
const settingsModalTitle = document.getElementById('settingsModalTitle');
const geminiApiKeyInput = document.getElementById('geminiApiKeyInput');
const sessionMinutesInput = document.getElementById('sessionMinutesInput');

const SETTINGS_PANELS = {
  apiKey: { title: 'Chave da API Gemini', onOpen(){ geminiApiKeyInput.value = getGeminiApiKey(); geminiApiKeyInput.type = 'password'; } },
  duration: { title: 'Duração da sessão', onOpen(){ sessionMinutesInput.value = getSessionMinutes(); } }
};

function showSettingsPanel(name){
  Object.keys(SETTINGS_PANELS).forEach(key => {
    document.getElementById(`settingsPanel-${key}`).hidden = key !== name;
  });
  const panel = SETTINGS_PANELS[name];
  settingsMenu.hidden = !!panel;
  settingsBackBtn.hidden = !panel;
  settingsModalTitle.textContent = panel ? panel.title : 'Configurações';
  if(panel) panel.onOpen();
  if(window.lucide) window.lucide.createIcons();
}

function openSettingsModal(panel = null){
  showSettingsPanel(panel);
  settingsModal.hidden = false;
  document.body.classList.add('modal-open');
}
function closeSettingsModal(){
  settingsModal.hidden = true;
  document.body.classList.remove('modal-open');
}

document.getElementById('settingsBtn').addEventListener('click', ()=> openSettingsModal());
document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsModal);
settingsBackBtn.addEventListener('click', ()=> showSettingsPanel(null));
settingsMenu.querySelectorAll('.settings-menu-item').forEach(item => {
  item.addEventListener('click', ()=> showSettingsPanel(item.dataset.panel));
});
settingsModal.addEventListener('click', (ev)=>{ if(ev.target === settingsModal) closeSettingsModal(); });
window.addEventListener('keydown', (ev)=>{
  if(ev.key !== 'Escape' || settingsModal.hidden) return;
  // Escape steps back to the menu first, then closes.
  if(settingsBackBtn.hidden) closeSettingsModal(); else showSettingsPanel(null);
});
document.getElementById('saveApiKeyBtn').addEventListener('click', ()=>{ setGeminiApiKey(geminiApiKeyInput.value.trim()); closeSettingsModal(); });
document.getElementById('saveDurationBtn').addEventListener('click', ()=>{ setSessionMinutes(clampSessionMinutes(sessionMinutesInput.value)); closeSettingsModal(); });
document.getElementById('toggleKeyVisibilityBtn').addEventListener('click', ()=>{ geminiApiKeyInput.type = geminiApiKeyInput.type === 'password' ? 'text' : 'password'; });

// Character stories (Gemini)
document.getElementById('generateStoriesBtn').addEventListener('click', ()=>{
  if(!currentProfileCharacter) return;
  scrollToStoriesSection();
  triggerStoryGeneration(currentProfileCharacter);
});

document.getElementById('openChatBtn').addEventListener('click', ()=>{
  if(!currentProfileCharacter) return;
  openChatTab(currentProfileCharacter);
});

document.getElementById('regenerateBtn').addEventListener('click', regenerateFromPopulationInput);

// Views ---------------------------------------------------------------------
// Two views on one page, switched by the URL hash: the waiting room (default)
// and the generator.
const patientsSection = document.getElementById('view-pacientes');
const VIEW_TITLES = { pacientes: 'Simulador clínico: pacientes', gerador: 'Simulador clínico: gerador' };
function showView(){
  const name = location.hash === '#gerador' ? 'gerador' : 'pacientes';
  patientsSection.hidden = name !== 'pacientes';
  generatorView.hidden = name !== 'gerador';
  document.querySelectorAll('[data-view-link]').forEach(link => {
    if(link.dataset.viewLink === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.title = VIEW_TITLES[name];
  if(name === 'gerador') renderScatter2D(scatterSVG);
  else patientsView.render();
}
window.addEventListener('hashchange', showView);
window.addEventListener('resize', () => { if(!generatorView.hidden) renderScatter2D(scatterSVG); });

patientsView = initPatientsView({
  getCharacters: () => state.characters,
  ageRanges,
  attend: attendPatient,
  restart: ch => {
    if(!confirm(`Recomeçar o caso de ${ch.name}? A próxima vez que você atender será uma primeira sessão. As conversas anteriores continuam salvas no navegador.`)) return false;
    try { localStorage.removeItem(caseKey(ch.id)); } catch(e){ /* nothing to remove */ }
    return true;
  }
});

// Initial population: the saved one if there is one, otherwise a fresh one.
const savedPopulation = loadPopulation();
if(savedPopulation){
  state.characters = savedPopulation.characters;
  state.generated = savedPopulation.generated;
  document.getElementById('popSize').value = state.characters.length;
} else {
  generatePopulation(parseInt(document.getElementById('popSize').value));
}
showView();

if(window.lucide) window.lucide.createIcons();
