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
// { remainingRatio, isFinalMessage }. Throws when no usable reply comes back.
export async function generatePatientReply(generate, { patient, history, rapport, symptoms, timing }){
  const exchange = history.filter(message => message.role === 'user').length;
  const insight = typeof patient.insight_level === 'number' ? patient.insight_level : 0.5;
  const neuroticism = typeof patient.personalityDomains?.N === 'number' ? patient.personalityDomains.N / 10 : 0.5;
  const system = buildPatientSystemPrompt(
    patient,
    resolvePhase(exchange, patient.sessionNumber || 1),
    resolveSessionPressure(timing.remainingRatio, timing.isFinalMessage),
    rapport,
    insight,
    symptoms && symptoms.activations,
    responseLengthGuidance(insight, neuroticism)
  );
  const request = {
    systemInstruction: { parts: [{ text: system }] },
    contents: history.map(message => ({ role: message.role, parts: [{ text: message.text }] })),
    generationConfig: { responseMimeType: 'application/json', responseSchema: PATIENT_RESPONSE_SCHEMA }
  };
  // One automatic retry: an empty or unreadable answer is usually a one-off.
  let reply = '';
  for(let attempt = 0; attempt < 2 && !reply; attempt++){
    reply = parsePatientReply(responseText(await generate(request)));
  }
  if(!reply) throw new Error('O paciente não conseguiu responder.');
  return reply;
}

export function modelEntry(reply, { rapportAfter, delta, symptomsAfter }){
  return {
    role: 'model', text: reply, rapport: rapportAfter, rapportDelta: delta,
    ...(symptomsAfter ? { symptoms: { activations: snapshot(symptomsAfter.activations), shift: symptomsAfter.shift, learned: symptomsAfter.learned || {} } } : {})
  };
}

// Whole turn in one call, for callers with no guardrail or screen to update.
// Returns the two history entries; the caller decides whether to keep them.
export async function runTurn(generate, { patient, history, symptomModel, text, timing }){
  const classification = await classifyIntervention(generate, text, history);
  const turn = applyClassification({ patient, history, symptomModel, classification });
  const userEntry = { role: 'user', text, intervention: classification.intervention, targets: classification.targets };
  const reply = await generatePatientReply(generate, {
    patient, history: [...history, userEntry], rapport: turn.rapportAfter, symptoms: turn.symptomsAfter, timing
  });
  return { userEntry, modelEntry: modelEntry(reply, turn), classification };
}

// --- Case preparation ------------------------------------------------------------------

export async function generateStories(generate, patient){
  const data = await generate({
    contents: [{ parts: [{ text: buildStoriesPrompt(patient, patient.personalitySummary, patient.functionalSummary) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: STORIES_RESPONSE_SCHEMA }
  });
  const text = responseText(data);
  if(!text) throw new Error('O Gemini não retornou conteúdo.');
  let parsed;
  try { parsed = JSON.parse(text); } catch(e){ throw new Error('Resposta do Gemini não é um JSON válido.'); }
  if(!parsed || !Array.isArray(parsed.stories) || !parsed.stories.length) throw new Error('Resposta do Gemini sem histórias válidas.');
  return parsed.stories;
}

// Present-life layer (prompts/lifePrompt.js). Needs the stories, so the life
// stays coherent with the biography.
export async function generateLife(generate, patient){
  const data = await generate({
    contents: [{ parts: [{ text: buildLifePrompt(patient) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: LIFE_RESPONSE_SCHEMA }
  });
  const text = responseText(data);
  if(!text) throw new Error('O Gemini não retornou a vida atual do paciente.');
  let life;
  try { life = JSON.parse(text); } catch(e){ throw new Error('Resposta do Gemini não é um JSON válido.'); }
  if(!life || typeof life.teoriaLeiga !== 'string') throw new Error('Vida atual do paciente incompleta.');
  return life;
}
