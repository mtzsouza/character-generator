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

export function buildReviewPrompt(patient, history, diagramData){
  const patientDiagnosis = inferPatientDiagnosis(patient);

  return `Você é um supervisor clínico experiente supervisionando um estagiário em psicoterapia cognitivo-comportamental. Acaba de revisar uma sessão de psicologia onde o estudante (psicólogo) interagiu com um paciente real (simulado).

O PACIENTE (como foi gerado):
- Nome: ${patient.name}
- Dados demográficos: ${patient.age} anos, ${patient.education}, ${patient.socioeconomic}
- Personalidade (Big Five, escala 0-10): Neurotismo ${(patient.personality?.N || 5).toFixed(1)}, Extroversão ${(patient.personality?.E || 5).toFixed(1)}, Abertura ${(patient.personality?.O || 5).toFixed(1)}, Agradabilidade ${(patient.personality?.A || 5).toFixed(1)}, Consciência ${(patient.personality?.C || 5).toFixed(1)}
- Histórico: ${patient.stories && patient.stories.length ? patient.stories.map(s => `${s.title || 'Sin título'} (${s.category})`).join('; ') : 'Sem histórias registradas'}

DIAGNOSIS PRESUMÍVEL DO PACIENTE (baseado em perfil):
${patientDiagnosis}

A FORMULAÇÃO DO ESTUDANTE (DCC preenchido):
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

function inferPatientDiagnosis(patient){
  const n = (patient.personality?.N || 5) / 10;
  const e = (patient.personality?.E || 5) / 10;
  const o = (patient.personality?.O || 5) / 10;
  const a = (patient.personality?.A || 5) / 10;
  const c = (patient.personality?.C || 5) / 10;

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
