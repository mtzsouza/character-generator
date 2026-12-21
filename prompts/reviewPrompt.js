// Review prompt for clinical supervision feedback.
// Evaluates student's formulation (DCC) against patient's actual profile.

export const REVIEW_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    coerenciaFormulacao: {
      type: 'OBJECT',
      properties: {
        avaliacao: { type: 'STRING', description: 'Assessment of whether student identified correct core beliefs' },
        comparacao: { type: 'STRING', description: 'Comparison between student DCC and patient actual formulation' },
        acertos: { type: 'ARRAY', items: { type: 'STRING' }, description: 'What student got right' },
        lacunas: { type: 'ARRAY', items: { type: 'STRING' }, description: 'What student missed' }
      },
      required: ['avaliacao', 'comparacao']
    },
    fidelidadeABC: {
      type: 'OBJECT',
      properties: {
        avaliacao: { type: 'STRING', description: 'Assessment of whether recorded situations match real conversation moments' },
        situacoesValidas: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Situations that matched real moments' },
        situacoesQuestionaveis: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Situations invented or conflated' }
      },
      required: ['avaliacao']
    },
    equilibrioTecnicaVinculo: {
      type: 'OBJECT',
      properties: {
        sokratica: { type: 'STRING', description: 'Assessment of Socratic questioning technique' },
        validacaoEmpatica: { type: 'STRING', description: 'Assessment of empathetic validation before exploring' },
        resistencia: { type: 'STRING', description: 'How student handled patient resistance and maintained alliance' },
        exemploPositivo: { type: 'STRING', description: 'Conversation excerpt showing good technique' }
      },
      required: ['sokratica', 'validacaoEmpatica']
    },
    feedbackQualitativo: {
      type: 'OBJECT',
      properties: {
        escutaAssertivaExemplo: { type: 'STRING', description: 'Conversation excerpt showing assertive listening' },
        areasDeImproveAssertivo: { type: 'STRING', description: 'Areas showing haste, anxiety, or premature diagnosis' },
        areasDeImproveExemplo: { type: 'STRING', description: 'Conversation excerpt showing area for improvement' },
        reflexao: { type: 'STRING', description: 'Reflective feedback on technique balance' }
      },
      required: ['reflexao']
    },
    gabarito: {
      type: 'OBJECT',
      properties: {
        crencasCenttraisReais: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Patient actual core beliefs from profile' },
        pressupostosReais: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Patient actual assumptions/rules' },
        estrategiasReais: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Patient actual compensation strategies' },
        padroesCenttrais: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Central patterns from patient history' }
      },
      required: ['crencasCenttraisReais']
    },
    resumoClinoco: { type: 'STRING', description: 'Clinical summary of formulation accuracy and technique balance' }
  },
  required: ['coerenciaFormulacao', 'resumoClinoco']
};

export function buildReviewPrompt(patient, history, diagramData, symptomTrajectory = ''){
  const patientDiagnosis = inferPatientDiagnosis(patient);

  return `Você é um supervisor clínico experiente supervisionando um estagiário em psicoterapia cognitivo-comportamental. Acaba de revisar uma sessão de psicologia onde o estudante (psicólogo) interagiu com um paciente real (simulado).

O PACIENTE (como foi gerado):
- Nome: ${patient.name}
- Dados demográficos: ${patient.age} anos, ${patient.education}, ${patient.socioeconomic}
- Personalidade (Big Five, escala 0-10): Neuroticismo ${domain(patient, 'N').toFixed(1)}, Extroversão ${domain(patient, 'E').toFixed(1)}, Abertura ${domain(patient, 'O').toFixed(1)}, Amabilidade ${domain(patient, 'A').toFixed(1)}, Conscienciosidade ${domain(patient, 'C').toFixed(1)}
- Funcionalidade (escala 0-10): ${patient.functionalSummary || '(não informada)'}
- Histórico familiar: ${patient.hereditaryPsychopathologyTendencies || '-'}${patient.life ? `\n- Como o paciente explica o próprio problema (teoria leiga): ${patient.life.teoriaLeiga}\n- O que o paciente não percebe sobre si (ponto cego, gabarito): ${patient.life.pontoCego}` : ''}${patient.life && patient.life.conceituacao ? `\n- Conceituação cognitiva do paciente (gabarito do Diagrama de Conceituação; o paciente não a conhece): crença central "${patient.life.conceituacao.crencaCentral}"; origem: ${patient.life.conceituacao.origem} Regras: ${(patient.life.conceituacao.regras || []).join('; ')}. Estratégias: ${(patient.life.conceituacao.estrategias || []).join('; ')}. Pensamentos automáticos típicos: ${(patient.life.conceituacao.pensamentosAutomaticos || []).join('; ')}. Onde aparece hoje: ${(patient.life.conceituacao.comoApareceHoje || []).join('; ')}. Compare com o diagrama do estudante sem exigir as mesmas palavras, e note que uma sessão raramente basta para chegar à crença central; valorize hipóteses bem fundamentadas no que o paciente trouxe.` : ''}${patient.sessionNumber > 1 ? `\n- Esta é a sessão ${patient.sessionNumber} do acompanhamento.` : ''}
- Histórico: ${patient.stories && patient.stories.length ? patient.stories.map(s => `${s.title || 'Sin título'} (${s.category})`).join('; ') : 'Sem histórias registradas'}

DIAGNOSIS PRESUMÍVEL DO PACIENTE (baseado em perfil):
${patientDiagnosis}

${symptomTrajectory ? `ESTADO INTERNO SIMULADO DO PACIENTE (rede de sintomas oculta, o estudante não via isso):
${symptomTrajectory}
Use esta evolução como evidência objetiva do efeito das intervenções: relacione quedas ou aumentos com trechos da conversa. Lembre que uma primeira sessão raramente produz grandes mudanças e que sintomas muito ativos em conjunto resistem mais.

` : ''}A FORMULAÇÃO DO ESTUDANTE (DCC preenchido):
Dados da infância: ${diagramData.infancia || '(não preenchido)'}
Crenças centrais: ${diagramData.crencas || '(não preenchido)'}
Pressupostos e regras: ${diagramData.pressupostos || '(não preenchido)'}
Estratégias compensatórias: ${diagramData.estrategias || '(não preenchido)'}

Situação 1:
- Situação: ${diagramData['s1-situacao'] || '(não preenchido)'}
- Pensamento automático: ${diagramData['s1-pensamento'] || '(não preenchido)'}
- Significado: ${diagramData['s1-significado'] || '(não preenchido)'}
- Emoção: ${diagramData['s1-emocao'] || '(não preenchido)'}
- Comportamento: ${diagramData['s1-comportamento'] || '(não preenchido)'}

Situação 2:
- Situação: ${diagramData['s2-situacao'] || '(não preenchido)'}
- Pensamento automático: ${diagramData['s2-pensamento'] || '(não preenchido)'}
- Significado: ${diagramData['s2-significado'] || '(não preenchido)'}
- Emoção: ${diagramData['s2-emocao'] || '(não preenchido)'}
- Comportamento: ${diagramData['s2-comportamento'] || '(não preenchido)'}

Situação 3:
- Situação: ${diagramData['s3-situacao'] || '(não preenchido)'}
- Pensamento automático: ${diagramData['s3-pensamento'] || '(não preenchido)'}
- Significado: ${diagramData['s3-significado'] || '(não preenchido)'}
- Emoção: ${diagramData['s3-emocao'] || '(não preenchido)'}
- Comportamento: ${diagramData['s3-comportamento'] || '(não preenchido)'}

TRANSCRIPT DA SESSÃO (últimas 15 trocas):
${formatHistoryExcerpt(history, 15)}

SUA TAREFA (como supervisor clínico):

1. **Coerência da Formulação (DCC)**: Avalie se o estudante deduziu corretamente as crenças nucleares do paciente com base nas pistas dadas na sessão. Compare a DCC preenchida contra o que você infere ser a formulação real do paciente. Valide ou corrija.

2. **Fidelidade do Modelo ABC**: As situações registradas representam fatos reais que emergiram na sessão, ou o estudante inventou/conflou detalhes? Procure por momentos na conversa que correspondem às situações listadas.

3. **Equilíbrio entre Técnica e Vínculo**:
   - O estudante soube dosar perguntas socráticas sem soar invasivo ou interrogatório?
   - Houve validação empática antes de explorar crenças nucleares?
   - O estudante foi capaz de lidar com resistência do paciente sem romper a aliança?

4. **Feedback Qualitativo**: Encontre trechos da conversa onde a escuta foi assertiva e congruente com o treinamento em TCC. Encontre também trechos onde houve pressa, ansiedade em diagnosticar, ou falta de empatia.

5. **Gabarito Reflexivo**: Revele a formação conceitual real do paciente (baseada no perfil gerado) para que o estudante compare com suas próprias hipóteses. Isso é para ensinar, não para criticar.

Responda em português clínico, como se estivesse em uma supervisão. Seja preciso, referenciando trechos da conversa. Equilibre feedback de crescimento com reconhecimento de acertos.`;
}

// Domain averages arrive as `personalityDomains` (N, E, O, A, C). Older sessions
// only carried facet scores, so fall back to averaging the facets of a domain.
function domain(patient, key){
  const d = patient.personalityDomains;
  if(d && typeof d[key] === 'number') return d[key];
  const facets = patient.personality ? Object.entries(patient.personality).filter(([k]) => k.startsWith(key) && /\d$/.test(k)) : [];
  if(facets.length) return facets.reduce((sum, [, v]) => sum + v, 0) / facets.length;
  return 5;
}

function inferPatientDiagnosis(patient){
  const n = domain(patient, 'N') / 10;
  const e = domain(patient, 'E') / 10;
  const o = domain(patient, 'O') / 10;
  const a = domain(patient, 'A') / 10;
  const c = domain(patient, 'C') / 10;

  const insights = [];
  if(n > 0.6) insights.push('traços de ansiedade, melancolia e vulnerabilidade elevados');
  if(e < 0.4) insights.push('introversão marcada, dificuldade em interação social');
  if(o < 0.4) insights.push('rigidez cognitiva, dificuldade com abstração e mudança');
  if(a < 0.4) insights.push('antagonismo, desconfiança relacional');
  if(c < 0.4) insights.push('desorganização, dificuldade com planejamento');

  const stories = patient.stories && patient.stories.length > 0
    ? `História relevante: ${patient.stories[0].summary}`
    : 'Histórico não detalhado.';

  return insights.length > 0
    ? `Padrão de personalidade com ${insights.join(', ')}. ${stories}`
    : `Perfil equilibrado. ${stories}`;
}

function formatHistoryExcerpt(history, maxTurns){
  if(!Array.isArray(history)) return '(histórico não disponível)';

  const recentTurns = history.slice(-maxTurns * 2);
  return recentTurns.map((msg, idx) => {
    const speaker = msg.role === 'user' ? 'Psicólogo' : 'Paciente';
    const text = msg.text || '';
    return `${speaker}: ${text}`;
  }).join('\n\n');
}
