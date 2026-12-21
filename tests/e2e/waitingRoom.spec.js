import { test, expect } from '@playwright/test';
import { mockGemini } from './mockGemini.js';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if(!sessionStorage.getItem('seeded')){
      localStorage.clear();
      localStorage.setItem('geminiApiKey', 'chave-de-teste');
      sessionStorage.setItem('seeded', '1');
    }
  });
});

test('the waiting room is the home screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Quem você vai atender hoje?' })).toBeVisible();
  await expect(page.locator('.patient-card')).toHaveCount(24);
  await expect(page.locator('#patientCount')).toHaveText('50 pacientes aguardando');
  await expect(page.locator('#view-gerador')).toBeHidden();
});

test('filters and search narrow the list', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-case-filter="complexo"]').click();
  const cards = page.locator('.patient-card');
  for(const card of await cards.all()) await expect(card).toHaveClass(/case-complexo/);
  await page.locator('[data-case-filter=""]').click();
  const name = await page.locator('.patient-card h3').first().textContent();
  await page.locator('#patientSearch').fill(name);
  await expect(page.locator('.patient-card h3').first()).toHaveText(name);
});

test('the population survives a reload', async ({ page }) => {
  await page.goto('/');
  const first = await page.locator('.patient-card h3').first().textContent();
  await page.waitForTimeout(400); // save is debounced
  await page.reload();
  await expect(page.locator('.patient-card h3').first()).toHaveText(first);
});

test('the generator lives in its own tab', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Gerador' }).click();
  await expect(page).toHaveURL(/#gerador$/);
  await expect(page.locator('#scatterPlot circle')).toHaveCount(50);
  await expect(page.locator('#view-pacientes')).toBeHidden();
});

test('Atender prepares the case and opens the session', async ({ page, context }) => {
  const calls = await mockGemini(context);
  await page.goto('/');
  const card = page.locator('.patient-card').first();
  const name = await card.locator('h3').textContent();
  const [chat] = await Promise.all([
    context.waitForEvent('page'),
    card.getByRole('button', { name: 'Atender' }).click()
  ]);
  await chat.waitForURL(/chat\.html\?session=/);
  await expect(chat.locator('#patientHeading')).toHaveText(name);
  expect(calls.filter(c => c.kind === 'stories')).toHaveLength(1);
  expect(calls.filter(c => c.kind === 'life')).toHaveLength(1);

  // A session in the new tab: start the clock, send one message.
  await chat.locator('#timerStartBtn').click();
  await chat.locator('#chatInput').fill('Olá, seja bem-vindo. Como você está?');
  await chat.locator('#sendBtn').click();
  await expect(chat.getByText('Nada tem tido graça.')).toBeVisible();
  const patientCall = calls.find(c => c.kind === 'patient');
  expect(patientCall.body.systemInstruction.parts[0].text).toContain('O QUE VOCÊ ESTÁ SENTINDO AGORA');

  // Back in the waiting room, the card shows the session and the case is kept.
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(card.locator('.patient-sessions')).toHaveText('1 sessão realizada');
  await page.reload();
  await expect(page.locator('.patient-card').first().locator('.patient-sessions')).toHaveText('1 sessão realizada');
});

test('regenerating keeps prepared patients', async ({ page, context }) => {
  await mockGemini(context);
  await page.goto('/');
  const card = page.locator('.patient-card').first();
  const name = await card.locator('h3').textContent();
  const [chat] = await Promise.all([context.waitForEvent('page'), card.getByRole('button', { name: 'Atender' }).click()]);
  await chat.waitForURL(/chat\.html/);
  await chat.close();
  await page.getByRole('link', { name: 'Gerador' }).click();
  await page.getByRole('button', { name: 'Gerar nova população' }).click();
  await page.getByRole('link', { name: 'Pacientes' }).click();
  await expect(page.locator('.patient-card h3').first()).toHaveText(name);
  await expect(page.locator('.patient-card').first().locator('.patient-sessions')).toHaveText('Caso preparado');
});

test('a cut-off patient reply is kept, and a failed one hands the message back', async ({ page, context }) => {
  await mockGemini(context);
  let mode = 'truncated';
  await context.route('**/generativelanguage.googleapis.com/**', async (route, request) => {
    const body = JSON.parse(request.postData());
    if(!body.systemInstruction) return route.fallback();
    const text = mode === 'truncated' ? '{"reply": "Ah, eu tava sentindo um aperto no peito e' : '{"broken';
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) });
  });
  await page.goto('/');
  const [chat] = await Promise.all([context.waitForEvent('page'), page.locator('.attend-btn').first().click()]);
  await chat.waitForURL(/chat\.html/);
  await chat.locator('#timerStartBtn').click();

  await chat.locator('#chatInput').fill('Oi, como você está?');
  await chat.locator('#sendBtn').click();
  await expect(chat.getByText('Ah, eu tava sentindo um aperto no peito e')).toBeVisible();

  mode = 'broken';
  await chat.locator('#chatInput').fill('E o que o médico disse?');
  await chat.locator('#sendBtn').click();
  await expect(chat.locator('#chatError')).toContainText('Sua mensagem voltou para a caixa de texto');
  await expect(chat.locator('#chatInput')).toHaveValue('E o que o médico disse?');
  await expect(chat.locator('.from-psychologist')).toHaveCount(1);
});

test('a case continues across sessions', async ({ page, context }) => {
  const calls = await mockGemini(context);
  await page.goto('/');
  const card = page.locator('.patient-card').first();
  const name = await card.locator('h3').textContent();
  const [chat] = await Promise.all([context.waitForEvent('page'), card.getByRole('button', { name: 'Atender' }).click()]);
  await chat.waitForURL(/chat\.html/);
  await expect(chat.locator('#sessionKicker')).toHaveText('Primeira sessão');

  // The patient prompt carries the present life, never the answer key.
  await chat.locator('#timerStartBtn').click();
  await chat.locator('#chatInput').fill('Como foi a sua semana?');
  await chat.locator('#sendBtn').click();
  await expect(chat.getByText('Nada tem tido graça.')).toBeVisible();
  const firstPrompt = calls.find(c => c.kind === 'patient').body.systemInstruction.parts[0].text;
  expect(firstPrompt).toContain('SUA VIDA AGORA');
  expect(firstPrompt).toContain('Acha que é cansaço do trabalho.');
  expect(firstPrompt).not.toContain('Faz tudo sozinha para evitar conflito.');
  expect(firstPrompt).toContain('Eu não dou conta sozinha');
  expect(firstPrompt).toContain('SEU JEITO DE FALAR');
  // Camada D: the patient decided first, and speaks from that decision.
  expect(calls.filter(c => c.kind === 'inner')).toHaveLength(1);
  expect(firstPrompt).toContain('Você entendeu assim: Ela quer saber como eu estou');
  expect(firstPrompt).toContain('Não vai contar: que chorei ontem');
  expect(firstPrompt).toMatch(/Tamanho: uma frase curta, e pare, no máximo 20 palavras/);

  // Scales: the patient fills them in.
  await chat.getByRole('button', { name: 'Escalas' }).click();
  await chat.getByRole('button', { name: 'Aplicar PHQ-9 e GAD-7' }).click();
  await expect(chat.locator('.measure-block')).toHaveCount(2);
  await expect(chat.locator('.measure-block').first().locator('.measure-item')).toHaveCount(9);

  // End the session and move on two weeks.
  await chat.locator('#timerEndBtn').click();
  await chat.locator('#endSessionConfirmBtn').click();
  await chat.locator('#nextSessionBtn').click();
  await chat.getByLabel('Duas semanas').check();
  await chat.locator('#advanceConfirmBtn').click();
  await expect(chat.locator('#sessionKicker')).toHaveText('Sessão 2 do acompanhamento');
  await expect(chat.locator('#patientHeading')).toHaveText(name);
  expect(calls.filter(c => c.kind === 'summary')).toHaveLength(1);
  expect(calls.filter(c => c.kind === 'interval')).toHaveLength(1);

  // The second session knows what happened in between.
  await chat.locator('#timerStartBtn').click();
  await chat.locator('#chatInput').fill('E como foram esses dias?');
  await chat.locator('#sendBtn').click();
  await expect(chat.locator('.from-patient')).toHaveCount(1);
  // The reply comes after the hidden thinking step, so wait for its call.
  await expect.poll(() => calls.filter(c => c.kind === 'patient').length).toBe(2);
  await expect(chat.getByText('Nada tem tido graça.')).toBeVisible();
  const secondPrompt = calls.filter(c => c.kind === 'patient').pop().body.systemInstruction.parts[0].text;
  expect(secondPrompt).toContain('ESTA É A SESSÃO 2');
  expect(secondPrompt).toContain('A mãe, Rita, foi ao médico na quarta.');
  expect(secondPrompt).toContain('Falei do cansaço e do café.');
  expect(secondPrompt).toContain('Choveu e faltou luz');

  // Supervision sees the interval as answer key.
  await chat.locator('#timerEndBtn').click();
  await chat.locator('#endSessionConfirmBtn').click();
  await chat.locator('#timerEndBtn').click();
  await expect(chat.locator('#reviewContent')).toContainText('Entre a sessão anterior e esta');
  await expect(chat.locator('#reviewContent')).toContainText('Anotar a hora que dorme');
  // And the patient's hidden thoughts, closed until opened.
  const thoughts = chat.locator('#reviewContent details.thoughts');
  await expect(thoughts).toContainText('O que o paciente pensou antes de cada resposta');
  await thoughts.locator('summary').click();
  await expect(thoughts).toContainText('Guardou: que chorei ontem');
  if(process.env.SHOT) await thoughts.screenshot({ path: process.env.SHOT });
  const review = calls.find(c => c.kind === 'review').body.contents[0].parts[0].text;
  expect(review).toContain('ENTRE A SESSÃO ANTERIOR E ESTA');
  expect(review).toContain('Faz tudo sozinha para evitar conflito.');

  // Waiting room: the case continues, and can be restarted.
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(card.locator('.patient-sessions')).toHaveText('Em acompanhamento: sessão 2');
  await expect(card.getByRole('button', { name: 'Continuar' })).toBeVisible();
  page.once('dialog', d => d.accept());
  await card.getByRole('button', { name: 'Recomeçar caso' }).click();
  await expect(card.getByRole('button', { name: 'Atender' })).toBeVisible();
});
