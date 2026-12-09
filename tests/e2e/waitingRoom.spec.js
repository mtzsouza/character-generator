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
