// Waiting room: the home screen. Lists the generated patients as intake cards
// so a student can pick a case and start a session in one click. The full
// profile (scores, stories) stays in the generator view, so nothing here gives
// away what the session is meant to uncover.

import { createNetwork, jointActivation, SYMPTOM_KEYS, EDGES } from './symptomNetwork.js';
import { readCase } from './chatFollowUp.js';

const PAGE_SIZE = 24;

export const CASE_LEVELS = [
  { key: 'leve', label: 'Caso leve', max: 0.3 },
  { key: 'moderado', label: 'Caso moderado', max: 0.55 },
  { key: 'complexo', label: 'Caso complexo', max: Infinity }
];

// The network is deterministic for a given profile, so it is computed once per
// character object and reused across renders.
const caseCache = new WeakMap();
export function caseOf(ch){
  if(caseCache.has(ch)) return caseCache.get(ch);
  let activations = null;
  let joint = 0;
  if(ch.personality && ch.functional){
    activations = createNetwork(ch).state.activations;
    joint = jointActivation(activations);
  }
  const level = CASE_LEVELS.find(l => joint < l.max);
  const info = { activations, joint, level };
  caseCache.set(ch, info);
  return info;
}

// --- Case glyph ----------------------------------------------------------------
// Symptoms sit on a ring in a fixed but shuffled order, so communities do not
// line up and the glyph shows how much is lit, not which symptoms are.
const GLYPH_ORDER = [0, 8, 3, 12, 6, 10, 1, 14, 5, 9, 2, 13, 7, 11, 4].map(i => SYMPTOM_KEYS[i]);
const GLYPH_POS = Object.fromEntries(GLYPH_ORDER.map((key, i) => {
  const angle = (i / GLYPH_ORDER.length) * Math.PI * 2 - Math.PI / 2;
  const r = i % 2 ? 22 : 27;
  return [key, [32 + r * Math.cos(angle), 32 + r * Math.sin(angle)]];
}));

function glyphSvg(activations){
  const a = activations || {};
  const edges = EDGES.map(([from, to]) => {
    const strength = Math.min(a[from] || 0, a[to] || 0);
    if(strength < 0.3) return '';
    const [x1, y1] = GLYPH_POS[from];
    const [x2, y2] = GLYPH_POS[to];
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" style="opacity:${(strength * 0.7).toFixed(2)}"/>`;
  }).join('');
  const nodes = GLYPH_ORDER.map(key => {
    const v = a[key] || 0;
    const [cx, cy] = GLYPH_POS[key];
    const lit = v >= 0.3;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${lit ? (2.4 + v * 2.6).toFixed(1) : 2}" class="${lit ? 'lit' : ''}"${lit ? ` style="opacity:${(0.45 + v * 0.55).toFixed(2)}"` : ''}/>`;
  }).join('');
  return `<svg class="case-glyph" viewBox="0 0 64 64" aria-hidden="true"><g class="glyph-edges">${edges}</g><g class="glyph-nodes">${nodes}</g></svg>`;
}

// --- Sessions already held -------------------------------------------------------
// The chat stores each conversation under chatHistory:<characterId>-<timestamp>.
function countSessions(){
  const counts = {};
  try {
    for(let i = 0; i < localStorage.length; i++){
      const key = localStorage.key(i);
      if(!key || !key.startsWith('chatHistory:')) continue;
      const match = key.slice('chatHistory:'.length).match(/^(.*)-\d+$/);
      if(!match) continue;
      const history = JSON.parse(localStorage.getItem(key) || '[]');
      if(Array.isArray(history) && history.some(m => m.role === 'user')){
        counts[match[1]] = (counts[match[1]] || 0) + 1;
      }
    }
  } catch(e){ /* storage unavailable */ }
  return counts;
}

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ageText(ch){
  return ch.age ? `${ch.age} anos` : ch.ageRange;
}

// --- View ---------------------------------------------------------------------------
export function initPatientsView({ getCharacters, ageRanges, attend, restart }){
  const list = document.getElementById('patientList');
  const count = document.getElementById('patientCount');
  const search = document.getElementById('patientSearch');
  const ageFilter = document.getElementById('patientAgeFilter');
  const levelButtons = Array.from(document.querySelectorAll('[data-case-filter]'));
  const moreBtn = document.getElementById('patientMoreBtn');
  const randomBtn = document.getElementById('randomPatientBtn');

  const filters = { text: '', age: '', level: '' };
  const busy = new Map(); // character id -> 'preparing' | error message
  let shown = PAGE_SIZE;

  ageRanges.forEach(range => {
    const option = document.createElement('option');
    option.value = range;
    option.textContent = range;
    ageFilter.appendChild(option);
  });

  function filtered(){
    const text = filters.text.trim().toLowerCase();
    return getCharacters().filter(ch =>
      (!text || ch.name.toLowerCase().includes(text) || (ch.occupation || '').toLowerCase().includes(text)) &&
      (!filters.age || ch.ageRange === filters.age) &&
      (!filters.level || caseOf(ch).level.key === filters.level)
    );
  }

  function cardHtml(ch, sessions){
    const info = caseOf(ch);
    const state = busy.get(ch.id);
    const preparing = state === 'preparing';
    const error = state && state !== 'preparing' ? state : '';
    const ready = !!(ch.stories && ch.stories.length);
    const record = readCase(ch.id);
    const caseNumber = record && record.sessions ? Math.max(...record.sessions.map(x => x.numero)) : 0;
    const sessionText = caseNumber > 1
      ? `Em acompanhamento: sessão ${caseNumber}`
      : sessions ? `${sessions} ${sessions === 1 ? 'sessão realizada' : 'sessões realizadas'}` : (ready ? 'Caso preparado' : 'Primeira consulta');
    const actionLabel = record ? 'Continuar' : 'Atender';
    return `<article class="patient-card case-${info.level.key}${preparing ? ' is-preparing' : ''}" data-id="${escapeHtml(ch.id)}">
      <div class="patient-head">
        ${glyphSvg(info.activations)}
        <div>
          <h3>${escapeHtml(ch.name)}</h3>
          <p class="patient-meta">${escapeHtml(ageText(ch))}, ${escapeHtml(ch.occupation)}</p>
        </div>
      </div>
      <dl class="patient-intake">
        <div><dt>Encaminhamento</dt><dd>${escapeHtml(ch.reasonForFirstVisit)}</dd></div>
        <div><dt>Histórico familiar</dt><dd>${escapeHtml(ch.hereditaryPsychopathologyTendencies)}</dd></div>
      </dl>
      ${error ? `<p class="patient-error" role="alert">${escapeHtml(error)}</p>` : ''}
      <footer class="patient-foot">
        <div class="patient-status">
          <span class="case-level">${info.level.label}</span>
          <span class="patient-sessions">${sessionText}</span>
          ${record ? `<button type="button" class="text-button restart-btn" data-restart="${escapeHtml(ch.id)}">Recomeçar caso</button>` : ''}
        </div>
        <button type="button" class="primary-button attend-btn" data-attend="${escapeHtml(ch.id)}" ${preparing ? 'disabled' : ''}>
          ${preparing ? '<i data-lucide="loader-2" class="spinner" aria-hidden="true"></i> Preparando caso' : (error ? 'Tentar de novo' : actionLabel)}
        </button>
      </footer>
    </article>`;
  }

  function render(){
    const all = getCharacters();
    const items = filtered();
    const sessions = countSessions();
    const visible = items.slice(0, shown);
    count.textContent = items.length === all.length
      ? `${all.length} ${all.length === 1 ? 'paciente aguardando' : 'pacientes aguardando'}`
      : `${items.length} de ${all.length} pacientes`;
    list.innerHTML = visible.length
      ? visible.map(ch => cardHtml(ch, sessions[ch.id] || 0)).join('')
      : `<p class="patient-empty">Nenhum paciente com esses filtros. Limpe a busca ou gere uma nova população na aba Gerador.</p>`;
    moreBtn.hidden = items.length <= shown;
    moreBtn.textContent = `Mostrar mais ${Math.min(PAGE_SIZE, items.length - shown)} pacientes`;
    randomBtn.disabled = !items.length;
    if(window.lucide) window.lucide.createIcons();
  }

  async function start(ch){
    if(busy.get(ch.id) === 'preparing') return;
    busy.set(ch.id, 'preparing');
    render();
    try {
      await attend(ch);
      busy.delete(ch.id);
    } catch(err){
      busy.set(ch.id, `Não foi possível preparar o caso: ${(err && err.message) || 'erro desconhecido'}`);
    }
    render();
  }

  list.addEventListener('click', ev => {
    const again = ev.target.closest('[data-restart]');
    if(again){
      const ch = getCharacters().find(c => c.id === again.dataset.restart);
      if(ch && restart && restart(ch)) render();
      return;
    }
    const btn = ev.target.closest('[data-attend]');
    if(!btn) return;
    const ch = getCharacters().find(c => c.id === btn.dataset.attend);
    if(ch) start(ch);
  });
  search.addEventListener('input', () => { filters.text = search.value; shown = PAGE_SIZE; render(); });
  ageFilter.addEventListener('change', () => { filters.age = ageFilter.value; shown = PAGE_SIZE; render(); });
  levelButtons.forEach(btn => btn.addEventListener('click', () => {
    filters.level = btn.dataset.caseFilter;
    levelButtons.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    shown = PAGE_SIZE;
    render();
  }));
  moreBtn.addEventListener('click', () => { shown += PAGE_SIZE; render(); });
  randomBtn.addEventListener('click', () => {
    const items = filtered();
    if(items.length) start(items[Math.floor(Math.random() * items.length)]);
  });
  // Coming back from a chat tab: refresh the session counts.
  window.addEventListener('focus', () => { if(!list.closest('[hidden]')) render(); });

  return { render };
}
