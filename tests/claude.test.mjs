// Run with: npm test
// The Claude adapter must translate the Gemini-shaped requests used everywhere.

import test from 'node:test';
import assert from 'node:assert/strict';
import { toClaudeRequest, toJsonSchema, fromClaudeResponse } from '../claude.js';
import { LIFE_RESPONSE_SCHEMA } from '../prompts/lifePrompt.js';

test('roles, system prompt and schema are translated', () => {
  const req = toClaudeRequest({
    systemInstruction: { parts: [{ text: 'Você é o paciente.' }] },
    contents: [{ role: 'user', parts: [{ text: 'Oi' }] }, { role: 'model', parts: [{ text: 'Oi.' }] }, { role: 'user', parts: [{ text: 'Tudo bem?' }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { reply: { type: 'STRING' } }, required: ['reply'] } }
  }, 'claude-haiku-5-5');
  assert.equal(req.system, 'Você é o paciente.');
  assert.deepEqual(req.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(req.output_config.format.schema, { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'], additionalProperties: false });
});

test('nested schemas are closed and lower-cased', () => {
  const s = toJsonSchema(LIFE_RESPONSE_SCHEMA);
  const walk = n => {
    if(n.type) assert.equal(n.type, n.type.toLowerCase());
    if(n.type === 'object') assert.equal(n.additionalProperties, false);
    Object.values(n.properties || {}).forEach(walk);
    if(n.items) walk(n.items);
  };
  walk(s);
});

test('responses come back in the Gemini shape', () => {
  const r = fromClaudeResponse({ content: [{ type: 'text', text: '{"reply":"oi"}' }], stop_reason: 'end_turn' });
  assert.equal(r.candidates[0].content.parts[0].text, '{"reply":"oi"}');
});
