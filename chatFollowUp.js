// Follow-up features of the chat page: the session number in the header, the
// PHQ-9 / GAD-7 the patient fills in, and moving the case to the next session.
// Kept apart from chat.js, which owns the conversation and the timer.

import { generateContent } from './gemini.js';
import { advanceToNextSession, sessionMeasures } from './sessionEngine.js';
import { INTERVAL_OPTIONS, PHQ9_ITEMS, GAD7_ITEMS, ITEM_OPTIONS } from './caseEngine.js';
import { OPENING_MODES } from './prompts/chatPrompt.js';

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const caseKey = characterId => `case:${characterId}`;

export function readCase(characterId){
  try { return JSON.parse(localStorage.getItem(caseKey(characterId)) || 'null'); }
  catch(e){ return null; }
}

export function writeCase(record){
  try { localStorage.setItem(caseKey(record.characterId), JSON.stringify(record)); return true; }
  catch(e){ return false; }
}

export function measuresAppliedKey(sessionId){
  return `chatMeasures:${sessionId}`;
}

export function initFollowUp({ patient, sessionId, symptomModel, getHistory, isSessionOver }){
  const number = patient.sessionNumber || 1;
  const kicker = document.getElementById('sessionKicker');
  if(kicker) kicker.textContent = number > 1 ? `Sessão ${number} do acompanhamento` : 'Primeira sessão';

  // --- Scales ------------------------------------------------------------------------
  const panel = document.getElementById('measuresPanel');
  const measures = sessionMeasures(patient, symptomModel, sessionId);

  function applied(){
    try { return !!localStorage.getItem(measuresAppliedKey(sessionId)); } catch(e){ return false; }
  }

  function renderInstrument(title, items, result){
    const rows = items.map((text, i) => {
      const v = result.items[i];
      const flag = title === 'PHQ-9' && i === 8 && v > 0 ? ' measure-alert' : '';
      return `<li class="measure-item${flag}"><span>${i + 1}. ${escapeHtml(text)}</span><strong>${escapeHtml(ITEM_OPTIONS[v])} <small>(${v})</small></strong></li>`;
    }).join('');
    return `<section class="measure-block"><h3>${title}: ${result.total} <small>${escapeHtml(result.faixa)}</small></h3><ol>${rows}</ol></section>`;
  }

  function renderMeasures(){
    if(!panel) return;
    if(!measures){
      panel.innerHTML = '<p class="small">Este paciente foi criado antes das escalas e não tem respostas simuladas.</p>';
      return;
    }
    if(!applied()){
      panel.innerHTML = `<p class="small">O paciente responde as escalas sobre as últimas duas semanas, de forma coerente com o estado dele no início desta sessão. As respostas ficam registradas no relatório.</p>
        <button id="applyMeasuresBtn" type="button" class="secondary-button">Aplicar PHQ-9 e GAD-7</button>`;
      panel.querySelector('#applyMeasuresBtn').addEventListener('click', () => {
        try { localStorage.setItem(measuresAppliedKey(sessionId), new Date().toISOString()); } catch(e){ /* in memory only */ }
        renderMeasures();
      });
      return;
    }
    const alert = measures.phq9.items[8] > 0
      ? '<p class="measure-warning" role="alert">Item 9 do PHQ-9 acima de zero: confira em voz alta com o paciente antes de seguir.</p>'
      : '';
    panel.innerHTML = alert + renderInstrument('PHQ-9', PHQ9_ITEMS, measures.phq9) + renderInstrument('GAD-7', GAD7_ITEMS, measures.gad7);
  }
  renderMeasures();

  // --- Next session ------------------------------------------------------------------
  const modal = document.getElementById('advanceModal');
  const options = document.getElementById('intervalOptions');
  const status = document.getElementById('advanceStatus');
  const confirmBtn = document.getElementById('advanceConfirmBtn');
  const cancelBtn = document.getElementById('advanceCancelBtn');
  const closeBtn = document.getElementById('advanceCloseBtn');
  const reportNextBtn = document.getElementById('reportNextSessionBtn');
  let working = false;

  INTERVAL_OPTIONS.forEach((opt, i) => {
    const label = document.createElement('label');
    label.className = 'interval-option';
    label.innerHTML = `<input type="radio" name="interval" value="${opt.days}" ${i === 0 ? 'checked' : ''}> ${escapeHtml(opt.label)}`;
    options.appendChild(label);
  });

  function open(){
    if(!getHistory().some(m => m.role === 'model')){
      status.textContent = 'Converse com o paciente antes de avançar: a próxima sessão parte do que aconteceu nesta.';
    } else {
      status.textContent = '';
    }
    modal.hidden = false;
    document.body.classList.add('modal-open');
    confirmBtn.focus();
  }
  function close(){
    if(working) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
  }

  async function advance(){
    if(working) return;
    if(!getHistory().some(m => m.role === 'model')) return;
    working = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    const days = Number((options.querySelector('input:checked') || {}).value) || 7;
    status.textContent = 'Simulando os dias até a próxima sessão…';
    try {
      const { nextPatient } = await advanceToNextSession(generateContent, {
        patient, history: getHistory(), symptomModel, days, seedKey: patient.id
      });
      const nextId = `${patient.id}-${Date.now()}`;
      nextPatient.openingMode = OPENING_MODES[Math.floor(Math.random() * OPENING_MODES.length)].key;
      nextPatient.previousSessionId = sessionId;
      localStorage.setItem(`chatSession:${nextId}`, JSON.stringify(nextPatient));
      const record = readCase(patient.id) || { characterId: patient.id, sessions: [{ numero: number, sessionId }] };
      if(!record.sessions.some(s => s.sessionId === sessionId)) record.sessions.push({ numero: number, sessionId });
      record.sessions.push({ numero: nextPatient.sessionNumber, sessionId: nextId });
      record.current = nextId;
      record.updatedAt = new Date().toISOString();
      writeCase(record);
      status.textContent = 'Abrindo a próxima sessão…';
      window.location.href = `chat.html?session=${encodeURIComponent(nextId)}`;
    } catch(err){
      working = false;
      confirmBtn.disabled = false;
      cancelBtn.disabled = false;
      status.textContent = `Não foi possível avançar: ${(err && err.message) || 'erro desconhecido'}. Tente de novo.`;
    }
  }

  confirmBtn.addEventListener('click', advance);
  cancelBtn.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  modal.addEventListener('click', ev => { if(ev.target === modal) close(); });
  if(reportNextBtn) reportNextBtn.addEventListener('click', () => {
    document.getElementById('reviewModal').hidden = true;
    open();
  });

  return {
    open,
    // Button shown next to the report button once the session is over.
    nextSessionButtonHtml: () => isSessionOver()
      ? '<button id="nextSessionBtn" class="icon-button" type="button" title="Próxima sessão" aria-label="Próxima sessão"><i data-lucide="skip-forward" aria-hidden="true"></i></button>'
      : '',
    measures,
    measuresApplied: applied
  };
}

// --- Supervision: what happened between the sessions -------------------------------------
const HOMEWORK_LABELS = { feita: 'feita', parcial: 'feita em parte', nao_feita: 'não feita', sem_tarefa: 'não havia tarefa combinada' };
const points = x => Math.round(x * 100);
const signed = x => (x > 0 ? `+${x}` : `${x}`);

const SOURCES = [
  ['sessao', 'Sessão anterior (o que ficou dela)'],
  ['tarefa', 'Tarefa entre sessões'],
  ['eventos', 'Acontecimentos da vida'],
  ['tempoEAcaso', 'Tempo e acaso (recuperação natural, oscilações)']
];

export function describeIntervalForReview(interval){
  if(!interval) return '';
  const hw = interval.homework || {};
  const task = hw.status === 'sem_tarefa' ? HOMEWORK_LABELS.sem_tarefa : `"${hw.descricao || ''}": ${HOMEWORK_LABELS[hw.status]}${hw.motivo ? ` (${hw.motivo})` : ''}`;
  const contributions = SOURCES.map(([k, label]) => `${label}: ${signed(points(interval.attribution[k]))}`).join('; ');
  return `ENTRE A SESSÃO ANTERIOR E ESTA (simulado; o estudante só sabe o que o paciente contou):
- Intervalo: ${interval.days} dias.
- O que aconteceu: ${(interval.relato || []).join(' ')}
- Tarefa: ${task}
- Carga de sintomas (0-100): início da sessão anterior ${points(interval.joint.inicioSessao)}, fim dela ${points(interval.joint.fimSessao)}, início desta ${points(interval.joint.proximaSessao)}.
- De onde veio a mudança (pontos de melhora; negativo = piora): ${contributions}.
Use isso para avaliar se o estudante investigou o intervalo (tarefa, acontecimentos) e para não atribuir à terapia o que veio da vida ou do tempo.`;
}

export function intervalHtml(interval){
  if(!interval) return '';
  const hw = interval.homework || {};
  const task = hw.status === 'sem_tarefa' ? HOMEWORK_LABELS.sem_tarefa
    : `${escapeHtml(hw.descricao || '')}: <strong>${HOMEWORK_LABELS[hw.status]}</strong>${hw.motivo ? ` (${escapeHtml(hw.motivo)})` : ''}`;
  const max = Math.max(0.01, ...SOURCES.map(([k]) => Math.abs(interval.attribution[k])));
  const bars = SOURCES.map(([k, label]) => {
    const v = interval.attribution[k];
    const width = Math.round(Math.abs(v) / max * 100);
    return `<div class="attr-row"><span>${label}</span><span class="attr-bar ${v >= 0 ? 'attr-good' : 'attr-bad'}"><i style="width:${width}%"></i></span><strong>${signed(points(v))}</strong></div>`;
  }).join('');
  return `<div class="report-section">
      <h3>Entre a sessão anterior e esta (gabarito)</h3>
      <p class="small">${interval.days} dias. Carga de sintomas: ${points(interval.joint.inicioSessao)} no início da sessão anterior, ${points(interval.joint.fimSessao)} no fim dela, ${points(interval.joint.proximaSessao)} no início desta.</p>
      <ul>${(interval.relato || []).map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
      <p><b>Tarefa:</b> ${task}</p>
      <p class="small">De onde veio a mudança, em pontos de melhora (negativo é piora):</p>
      <div class="attr-list">${bars}</div>
    </div>`;
}

export function describeMeasuresForReview(measures, applied){
  if(!measures) return '';
  if(!applied) return 'ESCALAS: o estudante não aplicou PHQ-9 nem GAD-7 nesta sessão.';
  return `ESCALAS aplicadas nesta sessão: PHQ-9 ${measures.phq9.total} (${measures.phq9.faixa}; item 9 = ${measures.phq9.items[8]}), GAD-7 ${measures.gad7.total} (${measures.gad7.faixa}).`;
}
