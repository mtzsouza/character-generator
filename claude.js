// Claude (Anthropic Messages API) behind the same interface as gemini.js.
//
// Every caller in this project builds Gemini-shaped requests
// ({ systemInstruction, contents, generationConfig.responseSchema }) and reads
// Gemini-shaped responses (candidates[0].content.parts[0].text). This adapter
// translates both ways, so the session engine, the case engine and the
// evaluation run unchanged on Claude.
//
// JSON answers use structured outputs (output_config.format with a JSON
// schema): https://platform.claude.com/docs/en/build-with-claude/structured-outputs

export const CLAUDE_DEFAULT_MODEL = 'claude-haiku-5-5';
const ENDPOINT = 'https://api.anthropic.com/v1/messages';
// The present-life JSON of a patient can pass 5k tokens; a cut-off answer is
// unreadable JSON, so leave plenty of room.
const MAX_TOKENS = 16000;

// Gemini schemas use OpenAPI-style upper-case types; JSON Schema wants lower
// case, and structured outputs want closed objects.
export function toJsonSchema(schema){
  if(!schema || typeof schema !== 'object') return schema;
  if(Array.isArray(schema)) return schema.map(toJsonSchema);
  const out = {};
  for(const [key, value] of Object.entries(schema)){
    if(key === 'type' && typeof value === 'string') out.type = value.toLowerCase();
    else if(key === 'properties') out.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonSchema(v)]));
    else if(key === 'items') out.items = toJsonSchema(value);
    else if(key === 'description' || key === 'enum' || key === 'required') out[key] = value;
  }
  if(out.type === 'object') out.additionalProperties = false;
  return out;
}

export function toClaudeRequest(body, model){
  const text = parts => (parts || []).map(p => p.text || '').join('');
  const messages = (body.contents || []).map(c => ({
    role: c.role === 'model' ? 'assistant' : 'user',
    content: text(c.parts)
  }));
  const request = { model, max_tokens: MAX_TOKENS, messages };
  if(body.systemInstruction) request.system = text(body.systemInstruction.parts);
  const schema = body.generationConfig && body.generationConfig.responseSchema;
  if(schema) request.output_config = { format: { type: 'json_schema', schema: toJsonSchema(schema) } };
  return request;
}

export function fromClaudeResponse(json){
  const text = (json.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return { candidates: [{ content: { parts: [{ text }] } }], stopReason: json.stop_reason };
}

export async function generateContentClaude(body, { apiKey, model = CLAUDE_DEFAULT_MODEL, browser = false }){
  if(!apiKey) throw new Error('Nenhuma chave da API do Claude configurada.');
  const headers = {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01'
  };
  // Calling straight from a web page needs this explicit opt-in.
  if(browser) headers['anthropic-dangerous-direct-browser-access'] = 'true';
  const response = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify(toClaudeRequest(body, model)) });
  if(!response.ok){
    let detail = '';
    try { const e = await response.json(); detail = (e.error && e.error.message) || ''; } catch(e){ /* not JSON */ }
    const err = new Error(`Falha ao chamar o Claude (${response.status})${detail ? ': ' + detail : ''}`);
    err.status = response.status;
    err.overloaded = response.status === 529 || response.status === 429 || response.status >= 500;
    // No credits left: retrying will not help.
    err.noCredit = /credit balance|billing/i.test(detail);
    if(err.noCredit) err.overloaded = false;
    throw err;
  }
  return fromClaudeResponse(await response.json());
}
