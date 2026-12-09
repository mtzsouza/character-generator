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
    if(body.systemInstruction){
      kind = 'patient';
      answer = { reply: 'Ah... tá difícil, sabe. Nada tem tido graça.' };
    } else if(text.includes('gerador de histórias')){
      kind = 'stories';
      answer = { stories: [
        { title: 'Escola', category: 'infancia', disclosure: 'facil', summary: 'Lembro da escola.' },
        { title: 'Trabalho', category: 'cotidiano', disclosure: 'facil', summary: 'O trabalho anda corrido.' },
        { title: 'Segredo', category: 'nucleo_oculto', disclosure: 'reservado', summary: 'Algo guardado.' }
      ] };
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
