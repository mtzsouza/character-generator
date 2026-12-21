// Prompt used to generate a character's biographical stories via Gemini.
// Kept isolated from app.js so the prompt text/categories can be reviewed and
// edited without touching application logic.

import { caseDesign, BELIEF_CATEGORIES } from '../patientDesign.js';

export const STORY_CATEGORIES = ['infancia', 'relacionamentos', 'cotidiano', 'motivo_consulta', 'nucleo_oculto'];
export const DISCLOSURE_LEVELS = ['facil', 'moderado', 'reservado'];

// Gemini responseSchema (generationConfig.responseSchema) constraining the
// structured JSON output for story generation.
export const STORIES_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    stories: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          category: { type: 'STRING', enum: STORY_CATEGORIES },
          disclosure: { type: 'STRING', enum: DISCLOSURE_LEVELS },
          summary: { type: 'STRING' },
          relatedTrait: { type: 'STRING' }
        },
        required: ['title', 'category', 'disclosure', 'summary']
      }
    }
  },
  required: ['stories']
};

export function buildStoriesPrompt(ch, personalitySummary, functionalSummary){
  const design = caseDesign(ch);
  return `Você é um gerador de histórias para uma ferramenta de treinamento de psicólogos. Gere material biográfico plausível e internamente consistente para o personagem fictício abaixo, que será usado por um estudante para treinar entrevistas clínicas.

Perfil do personagem:
- Nome: ${ch.name}
- Gênero: ${ch.gender}
- Faixa etária: ${ch.ageRange}
- Idade (exata): ${ch.age || '-'} anos
- Escolaridade: ${ch.education || 'Médio'}
- Nível socioeconômico: ${ch.socioeconomic || 'Classe C'}
- Ocupação: ${ch.occupation}
- Hobby: ${ch.hobby}
- Orientação sexual: ${ch.sexualOrientation}
- Saúde física: ${ch.physicalHealth}
- Tendência de psicopatologia hereditária: ${ch.hereditaryPsychopathologyTendencies}
- Estilo de comunicação: ${ch.communicationStyle}
- Motivo da primeira consulta: ${ch.reasonForFirstVisit}
- Médias de personalidade por domínio (escala 0-10, Big Five): ${personalitySummary}
- Funcionalidade por área (escala 0-10): ${functionalSummary}
- Tema que marcou a formação desta pessoa (sorteado; use como eixo da infância e do núcleo oculto): ${design.theme}
- Família da crença central que essas experiências formaram: ${BELIEF_CATEGORIES[design.belief]}

Todas as histórias devem ser coerentes com a escolaridade, classe social e idade do personagem: acontecimentos reais, problemas relevantes ao contexto dele, linguagem apropriada. Gere exatamente estas histórias, como fragmentos narrativos que o personagem poderia contar em primeira pessoa durante uma consulta:
- 1 a 2 histórias de categoria "infancia" (contexto familiar/formativo, ligado ao tema sorteado: as experiências que ensinaram a esta pessoa o que ela acredita sobre si, os outros e o mundo)
- 2 a 3 histórias de categoria "relacionamentos" (amizades, família atual, relacionamento amoroso)
- 2 a 3 histórias de categoria "cotidiano" (ligadas ao trabalho, ao hobby e à rotina, sem relação direta com qualquer diagnóstico)
- 1 a 2 histórias de categoria "motivo_consulta" (o incidente/gatilho concreto que levou o personagem a esta consulta, coerente com "${ch.reasonForFirstVisit}")
- 2 histórias de categoria "nucleo_oculto" (material mais reservado, coerente com a tendência de psicopatologia hereditária informada; se a tendência for "Nenhuma", baseie-se em dificuldades psicológicas comuns e coerentes com os traços de personalidade/funcionalidade informados, sem inventar um transtorno)

O passado precisa render no presente: pelo menos uma história de "relacionamentos" ou "cotidiano" deve mostrar o mesmo jeito de reagir aprendido lá atrás aparecendo hoje (a mesma regra ou forma de se proteger), sem dizer isso explicitamente. Fuja dos núcleos que todo personagem acaba tendo (a mãe deprimida trancada no quarto, o pai alcoólatra violento, o abuso escondido) a menos que sejam exatamente o tema sorteado.

Para cada história, defina "disclosure" como "facil" (o personagem comentaria isso espontaneamente), "moderado" (precisa de alguma empatia/pergunta direta) ou "reservado" (só revelaria com confiança construída). Histórias "nucleo_oculto" devem normalmente ser "reservado" ou "moderado", nunca "facil". Escreva os resumos em português do Brasil, em 2 a 4 frases, em tom narrativo e específico (evite clichês genéricos). Preencha "relatedTrait" com o traço relacionado (ex.: nome da tendência, ou sigla/nome da variável funcional ou domínio de personalidade) ou deixe em branco quando não houver relação direta (comum em "cotidiano").`;
}
