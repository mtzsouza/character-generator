// Fake Gemini for end-to-end tests. Picks a canned answer by recognising which
// prompt was sent, and records every request so tests can inspect prompts.
function wrap(obj){
  return { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] };
}

export async function mockGemini(context){
  const calls = [];
  await context.route('**/generativelanguage.googleapis.com/**', async route => {
    const body = JSON.parse(route.request().postData());
    const text = JSON.stringify(body);
    let kind, answer;
    if(body.systemInstruction && body.generationConfig?.responseSchema?.properties?.entendeu){
      kind = 'inner';
      answer = { entendeu: 'Ela quer saber como eu estou', sente: 'cansaço', quer: 'não parecer fraco', vaiContar: 'que está difícil', vaiGuardar: 'que chorei ontem', vontadeDeFalar: 'pouco', outraPergunta: 'Como estava o trânsito?' };
    } else if(body.systemInstruction){
      kind = 'patient';
      answer = { reply: 'Ah... tá difícil, sabe. Nada tem tido graça.' };
    } else if(text.includes('gerador de histórias')){
      kind = 'stories';
      answer = { stories: [
        { title: 'Escola', category: 'infancia', disclosure: 'facil', summary: 'Lembro da escola.' },
        { title: 'Trabalho', category: 'cotidiano', disclosure: 'facil', summary: 'O trabalho anda corrido.' },
        { title: 'Segredo', category: 'nucleo_oculto', disclosure: 'reservado', summary: 'Algo guardado.' }
      ] };
    } else if(text.includes('VIDA ATUAL de um personagem')){
      kind = 'life';
      answer = {
        casa: [{ nome: 'Rita', relacao: 'mãe', idade: 60, comoEsta: 'Cobra demais.' }], pessoasForaDeCasa: [],
        rotina: 'Acorda às 6h, trabalha até as 18h.', trabalho: 'Loja no centro.', dinheiro: 'Conta de luz atrasada.',
        saude: 'Dorme mal, muito café.', situacoesEmAberto: [{ titulo: 'Exame', detalhe: 'Precisa marcar cardiologista.', comoVe: 'Vai deixando.' }],
        incidentesRecentes: ['Queimou a mão no fogão'], teoriaLeiga: 'Acha que é cansaço do trabalho.',
        motivoDaBusca: 'O médico do posto mandou.', expectativa: 'Dormir melhor.', assuntosQueEvita: ['o pai'],
        pontoCego: 'Faz tudo sozinha para evitar conflito.',
        conceituacao: { crencaCentral: 'Eu não dou conta sozinha', origem: 'Cuidou dos irmãos aos nove anos.', regras: ['Se eu pedir ajuda, vão ver que sou fraca'],
          estrategias: ['Faz tudo sozinha'], pensamentosAutomaticos: ['Vou falhar de novo'], comoApareceHoje: ['Não pede ajuda em casa'] }
      };
    } else if(text.includes('extrai o que o paciente leva')){
      kind = 'summary';
      answer = { lembrancaDoPaciente: ['Falei do cansaço e do café.'], temas: ['sono'], tarefa: { combinada: true, descricao: 'Anotar a hora que dorme', alvos: ['sono'], dificuldade: 'facil' } };
    } else if(text.includes('entre duas sessões de psicoterapia')){
      kind = 'interval';
      answer = { relato: ['A mãe, Rita, foi ao médico na quarta.', 'Anotou a hora de dormir em três noites.'],
        incidentesRecentes: ['Choveu e faltou luz'], situacoesEmAberto: [{ titulo: 'Exame', detalhe: 'Marcou para dia 10.', comoVe: 'Aliviada.' }] };
    } else if(text.includes('classificando, em tempo real')){
      kind = 'classifier';
      answer = { intervention: 'validacao_empatica', targets: ['humor_deprimido'], rapportDelta: 20 };
    } else if(text.includes('supervisor clínico experiente')){
      kind = 'review';
      answer = { coerenciaFormulacao: { avaliacao: 'Boa formulação.', comparacao: 'Próxima do perfil.' }, resumoClinoco: 'Resumo da supervisão.' };
    } else {
      kind = 'guardrail';
      answer = { allowed: true, category: 'none', reason: '' };
    }
    calls.push({ kind, body });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wrap(answer)) });
  });
  return calls;
}
