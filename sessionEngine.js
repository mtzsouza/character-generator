// One therapy turn, without any screen: classify the psychologist's message,
// move rapport and the symptom network, then ask the patient to answer.
//
// Used by the chat page (chat.js) and by the evaluation harness
// (avaliacao/rodar.mjs), so both exercise exactly the same path. Every function
// takes `generate` (gemini.js generateContent, or a throttled/mocked version)
// instead of importing it, which keeps this module free of browser state.

import { responseText } from './gemini.js';
import {
  buildPatientSystemPrompt, parsePatientReply, responseLengthGuidance, resolvePhase,
  resolveSessionPressure, RAPPORT_INITIAL, normalizeRapportDelta, applyRapportDelta,
  PATIENT_RESPONSE_SCHEMA
} from './prompts/chatPrompt.js';
import { buildInterventionPrompt, INTERVENTION_RESPONSE_SCHEMA, NEUTRAL_CLASSIFICATION, sanitizeClassification } from './prompts/interventionPrompt.js';
import { buildStoriesPrompt, STORIES_RESPONSE_SCHEMA } from './prompts/storyPrompt.js';
import { buildLifePrompt, LIFE_RESPONSE_SCHEMA } from './prompts/lifePrompt.js';
import { buildSessionSummaryPrompt, SESSION_SUMMARY_SCHEMA, buildIntervalPrompt, INTERVAL_SCHEMA } from './prompts/casePrompt.js';
import { advanceCase, scoreMeasures, mulberry32, seedFrom } from './caseEngine.js';
import { speechProfile, turnDirective } from './patientDesign.js';
import { INNER_RESPONSE_SCHEMA, buildInnerDirective, buildSpeechDirective, sanitizeInner, settleInner, sizeFor } from './prompts/innerPrompt.js';
import { createNetwork, advance, interventionInputs, snapshot } from './symptomNetwork.js';

export const CONTEXT_TURNS = 6;

// --- State read from the history --------------------------------------------------

export function createSymptomModel(patient){
  if(!patient || !patient.personality) return null;
  const model = createNetwork(patient);
  // A follow-up session starts from where the case was left, not from scratch.
  if(patient.startSymptoms && patient.startSymptoms.activations){
    model.state = {
      activations: { ...model.state.activations, ...patient.startSymptoms.activations },
      shift: {},
      learned: { ...(patient.startSymptoms.learned || {}) }
    };
  }
  return model;
}

export function currentSymptomState(history, symptomModel){
  for(let i = history.length - 1; i >= 0; i--){
    if(history[i].role === 'model' && history[i].symptoms) return history[i].symptoms;
  }
  return symptomModel ? symptomModel.state : null;
}

export function currentRapport(history, patient){
  for(let i = history.length - 1; i >= 0; i--){
    if(history[i].role === 'model' && typeof history[i].rapport === 'number') return history[i].rapport;
  }
  return patient.rapport ?? RAPPORT_INITIAL;
}

// --- Calls --------------------------------------------------------------------------

// Fails open: a classification error counts the turn as neutral, since this
// only drives the simulation and never protects the patient.
export async function classifyIntervention(generate, text, history){
  try {
    const data = await generate({
      contents: [{ parts: [{ text: buildInterventionPrompt(text, history.slice(-CONTEXT_TURNS)) }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: INTERVENTION_RESPONSE_SCHEMA }
    });
    const raw = responseText(data);
    return raw ? sanitizeClassification(JSON.parse(raw)) : NEUTRAL_CLASSIFICATION;
  } catch(err){
    if(typeof console !== 'undefined') console.warn('Classificação da intervenção falhou:', err);
    return NEUTRAL_CLASSIFICATION;
  }
}

// Rapport and symptoms after the psychologist's message, before the patient
// answers: the patient responds from the new state.
export function applyClassification({ patient, history, symptomModel, classification }){
  const rapportBefore = currentRapport(history, patient);
  const delta = normalizeRapportDelta(classification.rapportDelta);
  const rapportAfter = applyRapportDelta(rapportBefore, delta);
  const symptomsBefore = currentSymptomState(history, symptomModel);
  const symptomsAfter = symptomModel && symptomsBefore
    ? advance(symptomModel.network, symptomsBefore, interventionInputs(classification, symptomsBefore.activations, rapportAfter))
    : null;
  return { delta, rapportAfter, symptomsAfter };
}

// `history` must already end with the psychologist's message. `timing` is
// { remainingRatio, isFinalMessage }. Returns { reply, inner }: `inner` is the
// hidden plan the patient made before speaking (null for patients from before
// the speech profile, or when that step failed). Throws when no usable reply
// comes back.
export async function generatePatientTurn(generate, { patient, history, rapport, symptoms, timing }){
  const exchange = history.filter(message => message.role === 'user').length;
  const insight = typeof patient.insight_level === 'number' ? patient.insight_level : 0.5;
  const neuroticism = typeof patient.personalityDomains?.N === 'number' ? patient.personalityDomains.N / 10 : 0.5;
  const profile = patient.life ? speechProfile(patient) : null;
  const directive = profile ? turnDirective(patient, profile, { sessionNumber: patient.sessionNumber || 1, exchange }) : null;
  const system = closing => buildPatientSystemPrompt(
    patient,
    resolvePhase(exchange, patient.sessionNumber || 1),
    resolveSessionPressure(timing.remainingRatio, timing.isFinalMessage),
    rapport,
    insight,
    symptoms && symptoms.activations,
    // Patients from before the speech profile keep the old length hint.
    profile ? '' : responseLengthGuidance(insight, neuroticism),
    closing
  );
  const contents = history.map(message => ({ role: message.role, parts: [{ text: message.text }] }));

  // Camada D: decide first, then speak. Fails open to the plain directive.
  let inner = null;
  if(directive){
    const previous = history.filter(m => m.role === 'model').map(m => m.inner);
    try {
      const data = await generate({
        systemInstruction: { parts: [{ text: system(buildInnerDirective(directive, previous)) }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', responseSchema: INNER_RESPONSE_SCHEMA }
      });
      const raw = responseText(data);
      inner = raw ? settleInner(sanitizeInner(JSON.parse(raw)), directive) : null;
    } catch(err){
      if(typeof console !== 'undefined') console.warn('Pensamento do paciente falhou:', err);
      inner = null;
    }
  }

  const closing = inner ? buildSpeechDirective(inner, directive, profile) : (directive ? directive.text : '');
  // A misheard question: the speech step sees what the patient thinks was
  // said, so the answer really fits the other question. The history keeps the
  // real one.
  const spoken = inner && inner.entendeuOutraCoisa && contents.length && contents[contents.length - 1].role === 'user'
    ? [...contents.slice(0, -1), { role: 'user', parts: [{ text: inner.ouviu }] }]
    : contents;
  const request = {
    systemInstruction: { parts: [{ text: system(closing) }] },
    contents: spoken,
    generationConfig: { responseMimeType: 'application/json', responseSchema: PATIENT_RESPONSE_SCHEMA }
  };
  const limit = inner ? sizeFor(inner, directive).max : (directive ? directive.max : Infinity);
  // One automatic retry: an empty or unreadable answer is usually a one-off.
  // A reply well over its maximum gets one more try, and the shorter one stays.
  let reply = '';
  for(let attempt = 0; attempt < 2 && !reply; attempt++){
    reply = parsePatientReply(responseText(await generate(request)));
  }
  if(!reply) throw new Error('O paciente não conseguiu responder.');
  if(countWords(reply) > limit * 1.3){
    try {
      const again = parsePatientReply(responseText(await generate(request)));
      if(again && countWords(again) < countWords(reply)) reply = again;
    } catch(err){ /* keep the first reply */ }
  }
  return { reply, inner };
}

export function countWords(text){
  return (String(text).match(/[\p{L}\p{N}]+/gu) || []).length;
}

// Older callers that only want the text.
export async function generatePatientReply(generate, args){
  return (await generatePatientTurn(generate, args)).reply;
}

export function modelEntry(reply, { rapportAfter, delta, symptomsAfter }, inner = null){
  return {
    role: 'model', text: reply, rapport: rapportAfter, rapportDelta: delta,
    ...(inner ? { inner } : {}),
    ...(symptomsAfter ? { symptoms: { activations: snapshot(symptomsAfter.activations), shift: symptomsAfter.shift, learned: symptomsAfter.learned || {} } } : {})
  };
}

// Whole turn in one call, for callers with no guardrail or screen to update.
// Returns the two history entries; the caller decides whether to keep them.
export async function runTurn(generate, { patient, history, symptomModel, text, timing }){
  const classification = await classifyIntervention(generate, text, history);
  const turn = applyClassification({ patient, history, symptomModel, classification });
  const userEntry = { role: 'user', text, intervention: classification.intervention, targets: classification.targets };
  const { reply, inner } = await generatePatientTurn(generate, {
    patient, history: [...history, userEntry], rapport: turn.rapportAfter, symptoms: turn.symptomsAfter, timing
  });
  return { userEntry, modelEntry: modelEntry(reply, turn, inner), classification };
}

// --- Case preparation ------------------------------------------------------------------

// A long JSON answer is sometimes cut off or malformed: ask once more before
// giving up, since preparing a case is a single, cheap step.
async function generatePreparation(generate, body, check, what){
  let lastError;
  for(let attempt = 0; attempt < 2; attempt++){
    const text = responseText(await generate(body));
    if(!text){ lastError = new Error(`O modelo não retornou ${what}.`); continue; }
    let parsed;
    try { parsed = JSON.parse(text); } catch(e){ lastError = new Error(`A resposta do modelo para ${what} veio incompleta (JSON inválido).`); continue; }
    const problem = check(parsed);
    if(!problem) return parsed;
    lastError = new Error(problem);
  }
  throw lastError;
}

export async function generateStories(generate, patient){
  const parsed = await generatePreparation(generate, {
    contents: [{ parts: [{ text: buildStoriesPrompt(patient, patient.personalitySummary, patient.functionalSummary) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: STORIES_RESPONSE_SCHEMA }
  }, p => (p && Array.isArray(p.stories) && p.stories.length ? null : 'Resposta do modelo sem histórias válidas.'), 'as histórias do paciente');
  return parsed.stories;
}

// Present-life layer (prompts/lifePrompt.js). Needs the stories, so the life
// stays coherent with the biography.
export async function generateLife(generate, patient){
  return generatePreparation(generate, {
    contents: [{ parts: [{ text: buildLifePrompt(patient) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: LIFE_RESPONSE_SCHEMA }
  }, p => (p && typeof p.teoriaLeiga === 'string' ? null : 'Vida atual do paciente incompleta.'), 'a vida atual do paciente');
}

// --- Moving the case to the next session ----------------------------------------------------
// The session summary and the interval narrative are LLM calls; whether the
// homework was done, what happened in the week and how the symptoms moved are
// decided by caseEngine.js. Returns the next session's patient entry plus the
// hidden record of the interval (for supervision).

async function generateJSON(generate, prompt, schema){
  const data = await generate({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema }
  });
  const text = responseText(data);
  if(!text) throw new Error('O Gemini não retornou conteúdo.');
  return JSON.parse(text);
}

const MEMORY_SESSIONS = 3;

export async function advanceToNextSession(generate, { patient, history, symptomModel, days = 7, seedKey }){
  if(!symptomModel) throw new Error('Este paciente foi criado antes da rede de sintomas e não pode avançar de sessão. Comece um caso novo pela sala de espera.');
  const sessionNumber = patient.sessionNumber || 1;
  const summary = await generateJSON(generate, buildSessionSummaryPrompt(patient, history), SESSION_SUMMARY_SCHEMA);
  const end = currentSymptomState(history, symptomModel);
  const advance = advanceCase({
    patient,
    network: symptomModel.network,
    sessionStart: { activations: symptomModel.state.activations, learned: symptomModel.state.learned || {} },
    sessionEnd: { activations: end.activations, shift: end.shift || {}, learned: end.learned || symptomModel.state.learned || {} },
    rapportEnd: currentRapport(history, patient),
    task: summary.tarefa,
    days,
    seed: seedFrom(`${seedKey || patient.id}:${sessionNumber}`),
    ongoing: patient.ongoingEvents || []
  });
  const narrative = await generateJSON(generate, buildIntervalPrompt(patient, advance), INTERVAL_SCHEMA);

  const memories = [...(patient.sessionMemories || []), { numero: sessionNumber, lembranca: summary.lembrancaDoPaciente || [] }];
  const previousSessions = memories.slice(-MEMORY_SESSIONS)
    .map(m => `- Sessão ${m.numero}: ${(m.lembranca || []).join(' ')}`).join('\n');
  const sinceLastSession = (narrative.relato || []).map(r => `- ${r}`).join('\n');

  const nextPatient = {
    ...patient,
    sessionNumber: sessionNumber + 1,
    rapport: advance.nextRapport,
    startSymptoms: advance.nextState,
    measures: advance.measures,
    ongoingEvents: advance.ongoingNext,
    sessionMemories: memories,
    previousSessions,
    sinceLastSession,
    life: {
      ...(patient.life || {}),
      incidentesRecentes: narrative.incidentesRecentes || (patient.life || {}).incidentesRecentes,
      situacoesEmAberto: narrative.situacoesEmAberto || (patient.life || {}).situacoesEmAberto
    },
    // Hidden record of what happened between the sessions, for supervision.
    lastInterval: {
      days: advance.days,
      relato: narrative.relato || [],
      events: advance.events,
      ongoing: advance.ongoing,
      homework: advance.homework,
      task: summary.tarefa,
      retention: advance.retention,
      joint: advance.joint,
      attribution: advance.attribution
    }
  };
  return { nextPatient, summary, advance, narrative };
}

// PHQ-9 and GAD-7 as the patient would fill them in at the start of this
// session. Follow-up sessions carry the scores drawn when the case advanced;
// a first session draws them from its own starting state.
export function sessionMeasures(patient, symptomModel, sessionId){
  if(patient.measures) return patient.measures;
  if(!symptomModel) return null;
  return scoreMeasures(symptomModel.state.activations, mulberry32(seedFrom(`medidas:${sessionId}`)));
}
