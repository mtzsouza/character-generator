// Patient chat - runs in its own tab and only ever sees a single patient's data,
// handed over through a session entry in localStorage.

import { generateContent, responseText, getGeminiApiKey } from './gemini.js';
import { DEFAULT_SESSION_MINUTES } from './settings.js';
import { RAPPORT_INITIAL, RAPPORT_MAX, RAPPORT_MIN } from './prompts/chatPrompt.js';
import { createSymptomModel, currentSymptomState as symptomStateOf, currentRapport as rapportOf, classifyIntervention as classifyWith, applyClassification, generatePatientTurn, modelEntry, CONTEXT_TURNS } from './sessionEngine.js';
import { buildGuardrailPrompt, GUARDRAIL_RESPONSE_SCHEMA, GUARDRAIL_NOTICES, OVERRIDABLE_CATEGORIES } from './prompts/guardrailPrompt.js';
import { DIAGRAM_FIELDS, buildDiagramForm } from './diagram.js';
import { buildReviewPrompt, REVIEW_RESPONSE_SCHEMA } from './prompts/reviewPrompt.js';
import { describeTrajectoryForReview, symptomLabel, SYMPTOM_KEYS } from './symptomNetwork.js';
import { describeInnerForReview } from './prompts/innerPrompt.js';
import { initFollowUp, describeIntervalForReview, intervalHtml, describeMeasuresForReview } from './chatFollowUp.js';

const params = new URLSearchParams(window.location.search);
const sessionId = params.get('session') || '';
const SESSION_KEY = `chatSession:${sessionId}`;
const HISTORY_KEY = `chatHistory:${sessionId}`;

function loadJSON(key){
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
  catch(e){ return null; }
}
function saveJSON(key, value){
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch(e){ /* storage unavailable or full - the chat still works in memory */ }
}

const patientHeading = document.getElementById('patientHeading');
const sessionError = document.getElementById('sessionError');
const chatWorkspace = document.getElementById('chatWorkspace');
const anamnese = document.getElementById('anamnese');
const chatMessages = document.getElementById('chatMessages');
const chatError = document.getElementById('chatError');
const chatForm = document.getElementById('chatForm');
const checkingNotice = document.getElementById('checkingNotice');
const guardrailNotice = document.getElementById('guardrailNotice');
const guardrailHeading = document.getElementById('guardrailHeading');
const guardrailReason = document.getElementById('guardrailReason');
const guardrailActions = document.getElementById('guardrailActions');
const chatInput = document.getElementById('chatInput');
const sendBtn = document.getElementById('sendBtn');
// Side panel (menu + views)
const sideMenu = document.getElementById('sideMenu');
const sideBackBtn = document.getElementById('sideBackBtn');
const sideTitle = document.getElementById('sideTitle');
const diagramForm = document.getElementById('diagramForm');

// Session timer -----------------------------------------------------------
// The clock is started manually and its end time is persisted, so a reload
// resumes the real remaining time instead of handing back a fresh session.
const TIMER_KEY = `chatTimer:${sessionId}`;
const TIMER_HIDDEN_STORAGE = 'timerHidden';
const timerStartBtn = document.getElementById('timerStartBtn');
const timerDisplay = document.getElementById('timerDisplay');
const timerVisibilityBtn = document.getElementById('timerVisibilityBtn');
const timerTooltip = document.getElementById('timerTooltip');
const timerButtonContainer = document.getElementById('timerButtonContainer');
const timerEndBtn = document.getElementById('timerEndBtn');
const endSessionModal = document.getElementById('endSessionModal');
const reviewModal = document.getElementById('reviewModal');
const reviewContent = document.getElementById('reviewContent');
const reviewCloseBtn = document.getElementById('reviewCloseBtn');
const reportDownloadBtn = document.getElementById('reportDownloadBtn');

let durationMs = DEFAULT_SESSION_MINUTES * 60000;
let endsAt = null;
let tickHandle = null;
// When the clock runs out the psychologist still gets one closing message, so
// the session can be wrapped up instead of being cut mid-sentence.
let finalMessageUsed = false;
let tooltipDismissed = false;

// idle -> running -> grace (one last message) -> closed
function timerState(){
  if(!endsAt) return 'idle';
  if(remainingMs() > 0) return 'running';
  return finalMessageUsed ? 'closed' : 'grace';
}
function isExpired(){
  const state = timerState();
  return state === 'grace' || state === 'closed';
}
function persistTimer(){
  saveJSON(TIMER_KEY, { endsAt, finalMessageUsed });
}
function remainingMs(){
  return endsAt ? Math.max(0, endsAt - Date.now()) : durationMs;
}
function formatClock(ms){
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
function isTimerHidden(){
  try { return localStorage.getItem(TIMER_HIDDEN_STORAGE) === '1'; } catch(e){ return false; }
}
function setTimerHidden(hidden){
  try { localStorage.setItem(TIMER_HIDDEN_STORAGE, hidden ? '1' : '0'); } catch(e){ /* preference just won't persist */ }
}

// Runs twice a second, so it only touches text.
function renderClock(){
  timerDisplay.textContent = isTimerHidden() ? '--:--' : formatClock(remainingMs());
  timerDisplay.classList.toggle('timer-ended', isExpired());
}

// Rebuilds icons, so it runs only on an actual state change.
function renderTimerChrome(){
  const hidden = isTimerHidden();
  const state = timerState();
  timerTooltip.hidden = !(state === 'grace' && !tooltipDismissed);
  timerStartBtn.hidden = state !== 'idle';

  // Button state: hide before session, disable during, submit on grace or closed without report, open report on closed with report
  if(state === 'idle'){
    // Before session: hide stop button
    timerButtonContainer.innerHTML = '';
  } else if(state === 'grace' || (state === 'closed' && !hasGeneratedReport())){
    // Session ended (timer or manual stop), show submit button
    timerButtonContainer.innerHTML = '<button id="timerEndBtn" class="icon-button timer-end" type="button" title="Enviar para análise" aria-label="Enviar para análise"><i data-lucide="send" aria-hidden="true"></i></button>';
    const newBtn = timerButtonContainer.querySelector('#timerEndBtn');
    newBtn.addEventListener('click', submitSessionForReview);
    if(window.lucide) window.lucide.createIcons();
  } else if(state === 'closed' && hasGeneratedReport()){
    // Report ready, show open button
    timerButtonContainer.innerHTML = '<button id="timerEndBtn" class="icon-button timer-end" type="button" title="Abrir relatório" aria-label="Abrir relatório"><i data-lucide="file-text" aria-hidden="true"></i></button>';
    const newBtn = timerButtonContainer.querySelector('#timerEndBtn');
    newBtn.addEventListener('click', showReviewModal);
    if(window.lucide) window.lucide.createIcons();
  } else {
    // During session or closed without report: show normal stop button
    timerButtonContainer.innerHTML = '<button id="timerEndBtn" class="icon-button timer-end" type="button" title="Encerrar a sessão agora" aria-label="Encerrar a sessão agora"><i data-lucide="circle-stop" aria-hidden="true"></i></button>';
    const newBtn = timerButtonContainer.querySelector('#timerEndBtn');
    newBtn.disabled = isExpired();
    newBtn.addEventListener('click', openEndSessionModal);
    if(window.lucide) window.lucide.createIcons();
  }

  if(followUp && (state === 'closed' || state === 'grace')){
    timerButtonContainer.insertAdjacentHTML('beforeend', followUp.nextSessionButtonHtml());
    const nextBtn = timerButtonContainer.querySelector('#nextSessionBtn');
    if(nextBtn) nextBtn.addEventListener('click', () => followUp.open());
  }

  timerVisibilityBtn.innerHTML = `<i data-lucide="${hidden ? 'eye-off' : 'eye'}" aria-hidden="true"></i>`;
  timerVisibilityBtn.title = hidden ? 'Mostrar o tempo' : 'Ocultar o tempo';
  timerVisibilityBtn.setAttribute('aria-label', timerVisibilityBtn.title);
  if(window.lucide) window.lucide.createIcons();
  renderClock();
}

function stopTicking(){
  if(tickHandle){ clearInterval(tickHandle); tickHandle = null; }
}

function tick(){
  renderClock();
  if(timerState() !== 'running'){
    stopTicking();
    renderTimerChrome();
    updateComposerState();
    renderMessages();
  }
}

function startTimer(){
  if(timerState() !== 'idle') return;
  endsAt = Date.now() + durationMs;
  persistTimer();
  stopTicking();
  tickHandle = setInterval(tick, 500);
  renderTimerChrome();
  updateComposerState();
  renderMessages();
  chatInput.focus();
}

function openEndSessionModal(){
  if(isExpired()) return;
  endSessionModal.hidden = false;
  document.body.classList.add('modal-open');
  document.getElementById('endSessionConfirmBtn').focus();
}
function closeEndSessionModal(){
  endSessionModal.hidden = true;
  document.body.classList.remove('modal-open');
}

// Ending early is deliberate, so it closes the session outright - no closing
// message, unlike letting the clock run out.
function endSessionNow(){
  closeEndSessionModal();
  if(isExpired()) return;
  endsAt = Date.now();
  finalMessageUsed = true;
  tooltipDismissed = true;
  persistTimer();
  stopTicking();
  renderClock();
  renderTimerChrome();
  updateComposerState();
  renderMessages();
}

// Review flow functions
const REVIEW_REPORT_KEY = `reviewReport:${sessionId}`;

function hasGeneratedReport(){
  try { return !!sessionStorage.getItem(REVIEW_REPORT_KEY); } catch(e){ return false; }
}

async function submitSessionForReview(){
  if(timerState() !== 'grace' && timerState() !== 'closed') return;

  // Show loading state
  timerButtonContainer.innerHTML = '<button class="icon-button" type="button" disabled><i data-lucide="loader-2" class="spinner" aria-hidden="true"></i></button>';
  if(window.lucide) window.lucide.createIcons();

  try {
    // Gather data for review
    const diagramData = loadJSON(DIAGRAM_KEY) || {};
    const trajectory = sessionTrajectory();
    const supervisionContext = [
      trajectory ? trajectory.text : '',
      describeIntervalForReview(patient.lastInterval),
      followUp ? describeMeasuresForReview(followUp.measures, followUp.measuresApplied()) : '',
      innerThoughtsForReview()
    ].filter(Boolean).join('\n\n');
    const reviewPromptText = buildReviewPrompt(patient, history, diagramData, supervisionContext);

    // Call Gemini for review generation
    const data = await generateContent({
      contents: [{ parts: [{ text: reviewPromptText }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: REVIEW_RESPONSE_SCHEMA }
    });

    const reportJson = responseText(data);
    if(!reportJson) throw new Error('Análise sem resposta.');

    const report = JSON.parse(reportJson);
    if(trajectory) report.trajetoria = trajectory.rows;
    if(patient.lastInterval) report.intervalo = patient.lastInterval;
    const thoughts = innerThoughts();
    if(thoughts.length) report.pensamentos = thoughts;
    if(followUp && followUp.measures && followUp.measuresApplied()) report.escalas = followUp.measures;

    // Store report in sessionStorage
    try { sessionStorage.setItem(REVIEW_REPORT_KEY, JSON.stringify(report)); } catch(e){ /* storage full */ }

    // Display report
    showReviewModal();
    renderTimerChrome(); // Update button to "Open Report"
  } catch(err){
    console.error('Review generation error:', err);
    showReviewModal(); // Show modal with error message
    reviewContent.innerHTML = `<p class="error">Erro ao gerar análise: ${(err && err.message) || 'Tente novamente.'}</p>`;
    renderTimerChrome();
  }
}

// Where the symptom network started and ended, for the supervision report.
function sessionTrajectory(){
  if(!symptomModel) return null;
  const initial = symptomModel.state.activations;
  const final = (currentSymptomState() || symptomModel.state).activations;
  const turns = history.filter(m => m.role === 'user').map(m => ({ intervention: m.intervention }));
  const rows = SYMPTOM_KEYS
    .map(key => ({ label: symptomLabel(key), start: initial[key], end: final[key] }))
    .filter(r => r.start >= 0.3 || r.end >= 0.3)
    .sort((a, b) => b.start - a.start);
  return { rows, text: describeTrajectoryForReview(initial, final, turns) };
}

function formatTrajectoryHtml(rows){
  if(!Array.isArray(rows) || !rows.length) return '';
  const pct = v => `${Math.round(v * 100)}%`;
  const items = rows.map(r => {
    const diff = Math.round((r.end - r.start) * 100);
    const sign = diff > 0 ? `+${diff}` : `${diff}`;
    return `<li><strong>${r.label}</strong>: ${pct(r.start)} → ${pct(r.end)} (${sign})</li>`;
  }).join('');
  return `<div class="report-section">
      <h3>Evolução dos sintomas na sessão (gabarito)</h3>
      <p class="small">Estado interno simulado do paciente, invisível durante a conversa.</p>
      <ul>${items}</ul>
    </div>`;
}

function showReviewModal(){
  const reportJson = (() => { try { return sessionStorage.getItem(REVIEW_REPORT_KEY); } catch(e){ return null; } })();
  if(!reportJson) {
    reviewContent.innerHTML = '<p>Nenhuma análise disponível. Por favor, submeta a sessão para análise.</p>';
  } else {
    const report = JSON.parse(reportJson);
    reviewContent.innerHTML = formatReportHtml(report);
  }
  reviewModal.hidden = false;
  document.body.classList.add('modal-open');
  reviewCloseBtn.focus();
}

function hideReviewModal(){
  reviewModal.hidden = true;
  document.body.classList.remove('modal-open');
}

function formatReportHtml(report){
  const html = `
    <div class="report-section">
      <h3>Coerência da Formulação (DCC)</h3>
      <p>${report.coerenciaFormulacao?.avaliacao || ''}</p>
      ${report.coerenciaFormulacao?.comparacao ? `<p><strong>Comparação:</strong> ${report.coerenciaFormulacao.comparacao}</p>` : ''}
      ${report.coerenciaFormulacao?.acertos?.length ? `<p><strong>Acertos:</strong> ${report.coerenciaFormulacao.acertos.join(', ')}</p>` : ''}
      ${report.coerenciaFormulacao?.lacunas?.length ? `<p><strong>Lacunas:</strong> ${report.coerenciaFormulacao.lacunas.join(', ')}</p>` : ''}
    </div>

    <div class="report-section">
      <h3>Fidelidade do Modelo ABC</h3>
      <p>${report.fidelidadeABC?.avaliacao || ''}</p>
      ${report.fidelidadeABC?.situacoesValidas?.length ? `<p><strong>Situações válidas:</strong> ${report.fidelidadeABC.situacoesValidas.join(', ')}</p>` : ''}
      ${report.fidelidadeABC?.situacoesQuestionaveis?.length ? `<p><strong>Situações questionáveis:</strong> ${report.fidelidadeABC.situacoesQuestionaveis.join(', ')}</p>` : ''}
    </div>

    <div class="report-section">
      <h3>Equilíbrio entre Técnica e Vínculo</h3>
      ${report.equilibrioTecnicaVinculo?.sokratica ? `<p><strong>Socratismo:</strong> ${report.equilibrioTecnicaVinculo.sokratica}</p>` : ''}
      ${report.equilibrioTecnicaVinculo?.validacaoEmpatica ? `<p><strong>Validação empática:</strong> ${report.equilibrioTecnicaVinculo.validacaoEmpatica}</p>` : ''}
      ${report.equilibrioTecnicaVinculo?.resistencia ? `<p><strong>Manejo de resistência:</strong> ${report.equilibrioTecnicaVinculo.resistencia}</p>` : ''}
      ${report.equilibrioTecnicaVinculo?.exemploPositivo ? `<p><strong>Exemplo positivo:</strong> <em>"${report.equilibrioTecnicaVinculo.exemploPositivo}"</em></p>` : ''}
    </div>

    <div class="report-section">
      <h3>Feedback Qualitativo</h3>
      ${report.feedbackQualitativo?.escutaAssertivaExemplo ? `<p><strong>Escuta assertiva:</strong> <em>"${report.feedbackQualitativo.escutaAssertivaExemplo}"</em></p>` : ''}
      ${report.feedbackQualitativo?.areasDeImproveAssertivo ? `<p><strong>Áreas de melhora:</strong> ${report.feedbackQualitativo.areasDeImproveAssertivo}</p>` : ''}
      ${report.feedbackQualitativo?.areasDeImproveExemplo ? `<p><strong>Exemplo de área para melhora:</strong> <em>"${report.feedbackQualitativo.areasDeImproveExemplo}"</em></p>` : ''}
      ${report.feedbackQualitativo?.reflexao ? `<p>${report.feedbackQualitativo.reflexao}</p>` : ''}
    </div>

    <div class="report-section">
      <h3>Gabarito Reflexivo (Resposta esperada)</h3>
      ${report.gabarito?.crencasCenttraisReais?.length ? `<p><strong>Crenças centrais reais:</strong> ${report.gabarito.crencasCenttraisReais.join(', ')}</p>` : ''}
      ${report.gabarito?.pressupostosReais?.length ? `<p><strong>Pressupostos reais:</strong> ${report.gabarito.pressupostosReais.join(', ')}</p>` : ''}
      ${report.gabarito?.estrategiasReais?.length ? `<p><strong>Estratégias reais:</strong> ${report.gabarito.estrategiasReais.join(', ')}</p>` : ''}
      ${report.gabarito?.padroesCenttrais?.length ? `<p><strong>Padrões centrais:</strong> ${report.gabarito.padroesCenttrais.join(', ')}</p>` : ''}
    </div>

    ${intervalHtml(report.intervalo)}
    ${formatTrajectoryHtml(report.trajetoria)}
    ${innerThoughtsHtml(report.pensamentos)}
    ${report.escalas ? `<div class="report-section"><h3>Escalas aplicadas</h3><p>PHQ-9: <strong>${report.escalas.phq9.total}</strong> (${report.escalas.phq9.faixa}). GAD-7: <strong>${report.escalas.gad7.total}</strong> (${report.escalas.gad7.faixa}).</p></div>` : ''}

    <div class="report-section">
      <h3>Resumo Clínico</h3>
      <p>${report.resumoClinoco || ''}</p>
    </div>
  `;
  return html;
}

// The hidden plan behind each reply (camada D), for the supervision report.
function innerThoughts(){
  const out = [];
  for(let i = 1; i < history.length; i++){
    const m = history[i];
    if(m.role === 'model' && m.inner && history[i - 1].role === 'user') out.push({ fala: history[i - 1].text, inner: m.inner });
  }
  return out;
}

function innerThoughtsForReview(){
  const text = describeInnerForReview(history);
  return text ? `O QUE O PACIENTE PENSOU ANTES DE CADA RESPOSTA (oculto, o estudante não via):\n${text}\nUse isto para mostrar ao estudante onde o paciente entendeu outra coisa, o que guardou e como as falas do estudante mudaram o que ele sentia e queria.` : '';
}

function escapeText(value){
  return String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function innerThoughtsHtml(list){
  if(!Array.isArray(list) || !list.length) return '';
  const items = list.map(t => `<li>
      <p class="thought-question">Você: “${escapeText(t.fala)}”</p>
      <p><strong>Entendeu:</strong> ${escapeText(t.inner.entendeu)}${t.inner.entendeuOutraCoisa ? ' <em>(entendeu outra coisa)</em>' : ''}</p>
      <p><strong>Sentia:</strong> ${escapeText(t.inner.sente)} · <strong>Queria:</strong> ${escapeText(t.inner.quer)}</p>
      ${t.inner.vaiGuardar ? `<p><strong>Guardou:</strong> ${escapeText(t.inner.vaiGuardar)}</p>` : ''}
    </li>`).join('');
  return `<div class="report-section">
    <details class="thoughts">
      <summary><h3>O que o paciente pensou antes de cada resposta</h3></summary>
      <p class="thoughts-note">Gabarito: o paciente decidia isto em segredo antes de falar.</p>
      <ol class="thoughts-list">${items}</ol>
    </details>
  </div>`;
}

function downloadReport(){
  const reportJson = (() => { try { return sessionStorage.getItem(REVIEW_REPORT_KEY); } catch(e){ return null; } })();
  if(!reportJson) return;

  const report = JSON.parse(reportJson);
  const text = formatReportText(report);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `relatorio-sessao-${sessionId}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function formatReportText(report){
  const lines = [
    'RELATÓRIO CLÍNICO DE SUPERVISÃO',
    '=' .repeat(50),
    '',
    'COERÊNCIA DA FORMULAÇÃO (DCC)',
    report.coerenciaFormulacao?.avaliacao || '',
    report.coerenciaFormulacao?.comparacao ? `Comparação: ${report.coerenciaFormulacao.comparacao}` : '',
    report.coerenciaFormulacao?.acertos?.length ? `Acertos: ${report.coerenciaFormulacao.acertos.join(', ')}` : '',
    report.coerenciaFormulacao?.lacunas?.length ? `Lacunas: ${report.coerenciaFormulacao.lacunas.join(', ')}` : '',
    '',
    'FIDELIDADE DO MODELO ABC',
    report.fidelidadeABC?.avaliacao || '',
    report.fidelidadeABC?.situacoesValidas?.length ? `Situações válidas: ${report.fidelidadeABC.situacoesValidas.join(', ')}` : '',
    report.fidelidadeABC?.situacoesQuestionaveis?.length ? `Situações questionáveis: ${report.fidelidadeABC.situacoesQuestionaveis.join(', ')}` : '',
    '',
    'EQUILÍBRIO ENTRE TÉCNICA E VÍNCULO',
    report.equilibrioTecnicaVinculo?.sokratica ? `Socratismo: ${report.equilibrioTecnicaVinculo.sokratica}` : '',
    report.equilibrioTecnicaVinculo?.validacaoEmpatica ? `Validação empática: ${report.equilibrioTecnicaVinculo.validacaoEmpatica}` : '',
    report.equilibrioTecnicaVinculo?.resistencia ? `Manejo de resistência: ${report.equilibrioTecnicaVinculo.resistencia}` : '',
    report.equilibrioTecnicaVinculo?.exemploPositivo ? `Exemplo positivo: "${report.equilibrioTecnicaVinculo.exemploPositivo}"` : '',
    '',
    'FEEDBACK QUALITATIVO',
    report.feedbackQualitativo?.escutaAssertivaExemplo ? `Escuta assertiva: "${report.feedbackQualitativo.escutaAssertivaExemplo}"` : '',
    report.feedbackQualitativo?.areasDeImproveAssertivo ? `Áreas de melhora: ${report.feedbackQualitativo.areasDeImproveAssertivo}` : '',
    report.feedbackQualitativo?.areasDeImproveExemplo ? `Exemplo: "${report.feedbackQualitativo.areasDeImproveExemplo}"` : '',
    report.feedbackQualitativo?.reflexao ? `${report.feedbackQualitativo.reflexao}` : '',
    '',
    'GABARITO REFLEXIVO',
    report.gabarito?.crencasCenttraisReais?.length ? `Crenças centrais reais: ${report.gabarito.crencasCenttraisReais.join(', ')}` : '',
    report.gabarito?.pressupostosReais?.length ? `Pressupostos reais: ${report.gabarito.pressupostosReais.join(', ')}` : '',
    report.gabarito?.estrategiasReais?.length ? `Estratégias reais: ${report.gabarito.estrategiasReais.join(', ')}` : '',
    report.gabarito?.padroesCenttrais?.length ? `Padrões centrais: ${report.gabarito.padroesCenttrais.join(', ')}` : '',
    '',
    ...(Array.isArray(report.trajetoria) && report.trajetoria.length ? [
      'EVOLUÇÃO DOS SINTOMAS NA SESSÃO (GABARITO)',
      ...report.trajetoria.map(r => `${r.label}: ${Math.round(r.start * 100)}% -> ${Math.round(r.end * 100)}%`),
      ''
    ] : []),
    ...(Array.isArray(report.pensamentos) && report.pensamentos.length ? [
      'O QUE O PACIENTE PENSOU ANTES DE CADA RESPOSTA (GABARITO)',
      ...report.pensamentos.map(t => `Você: ${t.fala}\n  Entendeu: ${t.inner.entendeu}\n  Sentia: ${t.inner.sente}\n  Queria: ${t.inner.quer}\n  Guardou: ${t.inner.vaiGuardar || 'nada'}`),
      ''
    ] : []),
    'RESUMO CLÍNICO',
    report.resumoClinoco || ''
  ];
  return lines.filter(l => l !== '').join('\n');
}

timerStartBtn.addEventListener('click', startTimer);
// timerEndBtn listener is now dynamic in renderTimerChrome()
document.getElementById('endSessionConfirmBtn').addEventListener('click', endSessionNow);
document.getElementById('endSessionCancelBtn').addEventListener('click', closeEndSessionModal);
document.getElementById('endSessionCloseBtn').addEventListener('click', closeEndSessionModal);
reviewCloseBtn.addEventListener('click', hideReviewModal);
reportDownloadBtn.addEventListener('click', downloadReport);
endSessionModal.addEventListener('click', (ev)=>{ if(ev.target === endSessionModal) closeEndSessionModal(); });
reviewModal.addEventListener('click', (ev)=>{ if(ev.target === reviewModal) hideReviewModal(); });
window.addEventListener('keydown', (ev)=>{
  if(ev.key === 'Escape'){
    if(!endSessionModal.hidden) closeEndSessionModal();
    if(!reviewModal.hidden) hideReviewModal();
  }
});
timerVisibilityBtn.addEventListener('click', ()=>{ setTimerHidden(!isTimerHidden()); renderTimerChrome(); });
document.getElementById('timerTooltipClose').addEventListener('click', ()=>{ tooltipDismissed = true; renderTimerChrome(); });

function initTimer(){
  durationMs = (patient.durationMinutes || DEFAULT_SESSION_MINUTES) * 60000;
  const stored = loadJSON(TIMER_KEY);
  if(stored && typeof stored.endsAt === 'number') endsAt = stored.endsAt;
  finalMessageUsed = !!(stored && stored.finalMessageUsed);
  if(timerState() === 'running') tickHandle = setInterval(tick, 500);
  renderTimerChrome();
}

// Side panel navigation (menu + views) -----
const SIDE_VIEWS = {
  anamnese: { title: 'Anamnese' },
  diagram: { title: 'Diagrama de Conceituação Cognitiva' },
  escalas: { title: 'Escalas' }
};

const DIAGRAM_KEY = `chatDiagram:${sessionId}`;
let diagramSaveTimeout = null;

function showSideView(name){
  Object.keys(SIDE_VIEWS).forEach(key => {
    const view = document.getElementById(`sideView-${key}`);
    if(view) view.hidden = key !== name;
  });
  const view = SIDE_VIEWS[name];
  sideMenu.hidden = !!view;
  sideBackBtn.hidden = !view;
  sideTitle.textContent = view ? view.title : 'Menu';
  if(window.lucide) window.lucide.createIcons();
}

function saveDiagramValue(id, value){
  clearTimeout(diagramSaveTimeout);
  const current = loadJSON(DIAGRAM_KEY) || {};
  current[id] = value;
  saveJSON(DIAGRAM_KEY, current);
  diagramSaveTimeout = setTimeout(() => { /* debounced save */ }, 400);
}

function initDiagram(){
  const saved = loadJSON(DIAGRAM_KEY) || {};
  buildDiagramForm(diagramForm, saved, (id, value) => saveDiagramValue(id, value));
  // Flush on blur and page unload
  diagramForm.addEventListener('blur', () => {
    const current = loadJSON(DIAGRAM_KEY) || {};
    Array.from(diagramForm.querySelectorAll('textarea')).forEach(ta => {
      current[ta.id] = ta.value;
    });
    saveJSON(DIAGRAM_KEY, current);
  }, true);
  window.addEventListener('pagehide', () => {
    const current = loadJSON(DIAGRAM_KEY) || {};
    Array.from(diagramForm.querySelectorAll('textarea')).forEach(ta => {
      current[ta.id] = ta.value;
    });
    saveJSON(DIAGRAM_KEY, current);
  });
}

// Wire side panel navigation
sideBackBtn.addEventListener('click', () => showSideView(null));
sideMenu.querySelectorAll('.side-menu-item').forEach(item => {
  item.addEventListener('click', () => showSideView(item.dataset.view));
});

// Session ------------------------------------------------------------------
const patient = sessionId ? loadJSON(SESSION_KEY) : null;

function startSession(){
  document.title = `Sessão com ${patient.name}`;
  patientHeading.textContent = patient.name;
  chatWorkspace.hidden = false;
  renderAnamnese();
  initDiagram();
  followUp = initFollowUp({
    patient, sessionId, symptomModel,
    getHistory: () => history,
    isSessionOver: () => timerState() === 'closed' || timerState() === 'grace'
  });
  showSideView(null); // Start in the main menu
  // The timer must be restored before the first render: the empty-state message
  // depends on whether the session is idle, running or already over.
  initTimer();
  renderMessages();
  updateComposerState();
}

// The anamnese intentionally shows only intake-level information. Personality
// scores, functional scores and the generated stories stay hidden - uncovering
// them through the conversation is the point of the exercise.
const ANAMNESE_FIELDS = [
  ['Gênero', 'gender'],
  ['Idade', 'age', (val) => val ? `${val} anos` : patient.ageRange],
  ['Ocupação', 'occupation'],
  ['Saúde física', 'physicalHealth'],
  ['Histórico familiar de psicopatologia', 'hereditaryPsychopathologyTendencies'],
  ['Encaminhamento', 'reasonForFirstVisit']
];

function renderAnamnese(){
  anamnese.innerHTML = '';
  ANAMNESE_FIELDS.forEach(([label, key, formatter]) => {
    const row = document.createElement('div');
    row.className = 'anamnese-row';
    const labelEl = document.createElement('span');
    labelEl.className = 'profile-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('strong');
    const rawValue = patient[key];
    valueEl.textContent = (formatter ? formatter(rawValue) : rawValue) || '-';
    row.append(labelEl, valueEl);
    anamnese.appendChild(row);
  });
}

// Chat ---------------------------------------------------------------------
// `history` doubles as the Gemini `contents` array, so the whole conversation is
// resent on every turn and nothing said earlier in this session is forgotten.
let history = loadJSON(HISTORY_KEY) || [];
let pending = false;
let checking = false;

// Hidden symptom network. Sessions opened before facet scores were handed over
// have no `personality`, so they simply run without it.
const symptomModel = createSymptomModel(patient);
let followUp = null; // set in startSession

function currentSymptomState(){
  return symptomStateOf(history, symptomModel);
}

function currentRapport(){
  return rapportOf(history, patient);
}

function renderMessages(){
  chatMessages.innerHTML = '';
  if(!history.length && !pending){
    const state = timerState();
    const empty = document.createElement('p');
    empty.className = 'small chat-empty';
    empty.textContent = state === 'idle'
      ? 'Inicie a sessão para começar.'
      : state === 'grace'
        ? 'O tempo acabou. Você ainda pode enviar uma última mensagem.'
        : state === 'closed'
          ? 'A sessão terminou.'
          : 'A sessão vai começar. Cumprimente o paciente para iniciar a conversa.';
    chatMessages.appendChild(empty);
  }
  history.forEach(message => {
    const el = document.createElement('div');
    el.className = `chat-message ${message.role === 'user' ? 'from-psychologist' : 'from-patient'}`;
    const author = document.createElement('span');
    author.className = 'chat-author';
    author.textContent = message.role === 'user' ? 'Você (psicólogo)' : patient.name;
    const body = document.createElement('p');
    body.textContent = message.text;
    el.append(author, body);
    chatMessages.appendChild(el);
  });
  if(pending){
    const el = document.createElement('div');
    el.className = 'chat-message from-patient chat-pending';
    const author = document.createElement('span');
    author.className = 'chat-author';
    author.textContent = patient.name;
    const body = document.createElement('p');
    const spinner = document.createElement('i');
    spinner.setAttribute('data-lucide', 'loader-2');
    spinner.className = 'spinner';
    body.append(spinner, document.createTextNode(' escrevendo...'));
    el.append(author, body);
    chatMessages.appendChild(el);
    if(window.lucide) window.lucide.createIcons();
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function setPending(value){
  pending = value;
  updateComposerState();
  renderMessages();
}

function canSend(){
  const state = timerState();
  return (state === 'running' || state === 'grace') && !pending && !checking;
}

function updateComposerState(){
  const state = timerState();
  const blocked = !canSend();
  chatInput.disabled = blocked;
  sendBtn.disabled = blocked;
  chatInput.placeholder = state === 'idle'
    ? 'Inicie a sessão no cronômetro para começar...'
    : state === 'grace'
      ? 'O tempo acabou. Escreva sua última mensagem...'
      : state === 'closed'
        ? 'A sessão terminou.'
        : 'Escreva sua fala como psicólogo...';
}

function showChatError(message){
  chatError.textContent = message;
  chatError.hidden = false;
}

// How many turns of context the guardrail judge sees, so tone and
// appropriateness are judged against what the patient just said.
const GUARDRAIL_CONTEXT_TURNS = CONTEXT_TURNS;

function setChecking(value){
  checking = value;
  checkingNotice.hidden = !value;
  updateComposerState();
}

function hideGuardrailNotice(){
  guardrailNotice.hidden = true;
  guardrailActions.innerHTML = '';
}

// Blocked messages never reach `history`, so they neither pollute the patient's
// context nor advance the conversation phase.
function showGuardrailBlock({ kind, category, reason, text }){
  chatInput.value = text;
  guardrailHeading.textContent = kind === 'error'
    ? 'Não foi possível verificar a mensagem.'
    : (GUARDRAIL_NOTICES[category] || GUARDRAIL_NOTICES.none);
  guardrailReason.textContent = kind === 'error'
    ? 'A verificação falhou, então a mensagem não foi enviada. Tente novamente.'
    : (reason || '');
  guardrailReason.hidden = !guardrailReason.textContent;
  guardrailActions.innerHTML = '';
  guardrailNotice.hidden = false;
  // Hard-blocked categories (injection, inappropriate) get the notice but no
  // action button - there is deliberately no way to send them.
  const action = kind === 'error'
    ? { label: 'Tentar novamente', send: ()=> sendMessage(text) }
    : OVERRIDABLE_CATEGORIES.includes(category)
      ? { label: 'Enviar mesmo assim', send: ()=> sendMessage(text, { skipGuardrail: true }) }
      : null;
  if(!action) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary-button';
  button.textContent = action.label;
  button.addEventListener('click', ()=>{ hideGuardrailNotice(); chatInput.value = ''; action.send(); });
  guardrailActions.appendChild(button);
}

async function checkGuardrails(text){
  const data = await generateContent({
    contents: [{ parts: [{ text: buildGuardrailPrompt(text, history.slice(-GUARDRAIL_CONTEXT_TURNS)) }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: GUARDRAIL_RESPONSE_SCHEMA }
  });
  const raw = responseText(data);
  if(!raw) throw new Error('Verificação sem resposta.');
  const verdict = JSON.parse(raw);
  if(typeof verdict.allowed !== 'boolean') throw new Error('Verificação inválida.');
  return verdict;
}

function classifyIntervention(text){
  return classifyWith(generateContent, text, history);
}

async function sendMessage(text, { skipGuardrail = false } = {}){
  const state = timerState();
  if(state !== 'running' && state !== 'grace'){
    showChatError(state === 'idle' ? 'Inicie a sessão para enviar mensagens.' : 'A sessão terminou.');
    return;
  }
  if(!getGeminiApiKey()){
    showChatError('Nenhuma chave da API configurada. Configure-a no gerador de personagens e abra a conversa novamente.');
    return;
  }
  chatError.hidden = true;
  hideGuardrailNotice();

  // Fail closed: a failed check blocks the message rather than letting it through.
  // The classifier runs alongside the guardrail so it adds no waiting time.
  const classificationPromise = classifyIntervention(text);
  if(!skipGuardrail){
    setChecking(true);
    let verdict;
    try {
      verdict = await checkGuardrails(text);
    } catch(err){
      setChecking(false);
      showGuardrailBlock({ kind: 'error', text });
      return;
    }
    setChecking(false);
    if(!verdict.allowed){
      showGuardrailBlock({ kind: 'violation', category: verdict.category, reason: verdict.reason, text });
      return;
    }
  }

  const isFinalMessage = timerState() === 'grace';
  const remainingRatio = durationMs > 0 ? remainingMs() / durationMs : 0;
  if(isFinalMessage){
    finalMessageUsed = true;
    persistTimer();
    renderTimerChrome();
  }
  setPending(true);
  const classification = await classificationPromise;
  const turn = applyClassification({ patient, history, symptomModel, classification });
  history.push({ role: 'user', text, intervention: classification.intervention, targets: classification.targets });
  saveJSON(HISTORY_KEY, history);
  try {
    const { reply, inner } = await generatePatientTurn(generateContent, {
      patient, history, rapport: turn.rapportAfter, symptoms: turn.symptomsAfter,
      timing: { remainingRatio, isFinalMessage }
    });
    history.push(modelEntry(reply, turn, inner));
    saveJSON(HISTORY_KEY, history);
  } catch(err){
    // Take the unanswered message back out, so the conversation never has a
    // question without a reply, and hand it back for a one-click resend.
    if(history.length && history[history.length - 1].role === 'user' && history[history.length - 1].text === text){
      history.pop();
      saveJSON(HISTORY_KEY, history);
    }
    if(isFinalMessage){
      finalMessageUsed = false;
      persistTimer();
      renderTimerChrome();
    }
    if(!chatInput.value.trim()) chatInput.value = text;
    renderMessages();
    showChatError(`${(err && err.message) || 'Erro ao falar com o paciente.'} Sua mensagem voltou para a caixa de texto: envie de novo.`);
  }
  setPending(false);
}

chatForm.addEventListener('submit', (ev)=>{
  ev.preventDefault();
  const text = chatInput.value.trim();
  if(!text || pending || checking) return;
  chatInput.value = '';
  sendMessage(text);
});

chatInput.addEventListener('keydown', (ev)=>{
  if(ev.key === 'Enter' && !ev.shiftKey){
    ev.preventDefault();
    chatForm.requestSubmit();
  }
});

if(window.lucide) window.lucide.createIcons();

// Bootstrap last, so every binding above is initialised before the session renders.
if(!patient){
  patientHeading.textContent = 'Sessão não encontrada';
  sessionError.hidden = false;
  sessionError.textContent = 'Nenhum paciente foi carregado nesta aba. Volte ao gerador, abra o perfil de um personagem que já tenha histórias geradas e clique no ícone de conversa.';
} else {
  startSession();
}
