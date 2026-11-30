import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const providerConfig = () => JSON.parse(readFileSync(path.join(root, 'config', 'llm-provider.json'), 'utf8'))

function extractJson(text) {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start < 0 || end < 0) throw new Error('Model did not return JSON')
  return JSON.parse(text.slice(start, end + 1))
}

/** The API key: "apiKey" in the config, else the first of the "apiKeyEnv" environment variables that is set. */
const apiKeyOf = (provider) => provider.apiKey || [].concat(provider.apiKeyEnv || []).map((k) => process.env[k]).find(Boolean) || ''

/**
 * Single-turn request to the configured OpenAI-compatible model; content is a string or content-parts array.
 * Per-task overrides (model, maxTokens, temperature, extraBody) come from config/llm-provider.json "tasks".
 * "tokenParam" names the length limit ("max_completion_tokens" for OpenAI's newer models, which count reasoning
 * tokens in it); a null "temperature" is left out (those models only take the default).
 */
export async function chatJson(task, content) {
  const base = providerConfig()
  const provider = { ...base, ...(base.tasks?.[task] || {}) }
  const body = {
    model: provider.model,
    ...(provider.temperature == null ? {} : { temperature: provider.temperature }),
    [provider.tokenParam || 'max_tokens']: provider.maxTokens,
    messages: [{ role: 'user', content }],
    ...(provider.extraBody || {}),
  }
  if (provider.jsonMode) body.response_format = { type: 'json_object' }
  const apiKey = apiKeyOf(provider)
  const res = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(provider.timeoutMs),
  })
  if (!res.ok) {
    console.error(`[llm] ${task}: ${provider.model} returned ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
    throw Object.assign(new Error(`LLM provider returned ${res.status}`), { status: 502 })
  }
  const data = await res.json()
  if (data.choices?.[0]?.finish_reason === 'length') console.error(`[llm] ${task}: ${provider.model} hit the ${provider.maxTokens}-token limit`)
  return { model: provider.model, json: extractJson(data.choices?.[0]?.message?.content ?? '') }
}
