export type ProviderName = "gemini" | "openai" | "litellm";

export interface ProviderResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

export interface ProviderSettings {
  provider: ProviderName;
  model: string;
  input_paise_per_million: number;
  output_paise_per_million: number;
}

export const PROVIDER_NAMES: ProviderName[] = ["litellm", "openai", "gemini"];

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-4o-mini",
  litellm: "gpt-4o-mini",
};

const TIMEOUT_MS = 90_000;
const RETIRED_GEMINI_MODELS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
]);

export function resolveGeminiModel(model: string): string {
  const trimmed = model.trim();
  return RETIRED_GEMINI_MODELS.has(trimmed) ? DEFAULT_MODELS.gemini : trimmed;
}

function geminiText(body: Record<string, unknown>): string {
  const candidates = Array.isArray(body.candidates) ? body.candidates : [];
  const first = candidates[0] as { content?: { parts?: Array<{ text?: unknown; thought?: unknown }> } } | undefined;
  const parts = first?.content?.parts ?? [];
  return parts
    .filter((part) => part && part.thought !== true && typeof part.text === "string")
    .map((part) => String(part.text))
    .join("")
    .trim();
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
        return String((part as { text: string }).text);
      }
      return "";
    }).join("").trim();
  }
  if (content && typeof content === "object") {
    try {
      return JSON.stringify(content);
    } catch {
      return "";
    }
  }
  return "";
}

async function readError(response: Response, label: string): Promise<never> {
  const raw = await response.text().catch(() => "");
  let detail = raw.slice(0, 240);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
    if (typeof parsed.error === "string") detail = parsed.error;
    else if (parsed.error?.message) detail = parsed.error.message;
  } catch {
    // keep the raw snippet
  }
  if (label === "LiteLLM" && /virtual key expected|expected to start with ['"]sk-/i.test(detail)) {
    throw new Error("LiteLLM needs a virtual key that starts with sk-. Set LITELLM_API_KEY in Coolify to that virtual key, then redeploy. A Google, Gemini, or other vendor key will not work here.");
  }
  throw new Error(`${label} responded with status ${response.status}${detail ? `: ${detail}` : ""}`);
}

async function callGemini(model: string, prompt: string, apiKey: string): Promise<ProviderResult> {
  const resolved = resolveGeminiModel(model);
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          thinkingConfig: { thinkingLevel: "MINIMAL", includeThoughts: false },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) await readError(response, "Gemini");
  const body = await response.json() as Record<string, unknown>;
  const text = geminiText(body);
  if (!text) throw new Error("Gemini returned no text");
  const usage = (body.usageMetadata ?? {}) as { promptTokenCount?: number; candidatesTokenCount?: number };
  return {
    text,
    tokensIn: Number(usage.promptTokenCount ?? 0),
    tokensOut: Number(usage.candidatesTokenCount ?? 0),
  };
}

function openAiCompatibleUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/v1") ? `${trimmed}/chat/completions` : `${trimmed}/v1/chat/completions`;
}

function jsonModeRejected(status: number, detail: string): boolean {
  return status === 400 || status === 422
    ? /response_format|json_object|json mode|json_schema/i.test(detail)
    : false;
}

async function callOpenAiCompatible(
  baseUrl: string,
  model: string,
  prompt: string,
  apiKey: string,
  label: string,
  jsonMode = true,
): Promise<ProviderResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const trimmedKey = apiKey.trim();
  if (trimmedKey) headers.Authorization = `Bearer ${trimmedKey}`;
  const payload: Record<string, unknown> = {
    model,
    temperature: 0.3,
    messages: [
      { role: "system", content: "Return only valid JSON for the requested questions. Do not add markdown or commentary." },
      { role: "user", content: prompt },
    ],
  };
  if (jsonMode) payload.response_format = { type: "json_object" };
  const response = await fetch(openAiCompatibleUrl(baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const raw = await response.clone().text().catch(() => "");
    if (jsonMode && jsonModeRejected(response.status, raw)) {
      return callOpenAiCompatible(baseUrl, model, prompt, apiKey, label, false);
    }
    await readError(response, label);
  }
  const body = await response.json();
  const choice = body?.choices?.[0]?.message ?? {};
  const text = messageText(choice.content) || messageText(choice.parsed) || messageText(body?.output_text);
  if (!text) throw new Error(`${label} returned no text`);
  return {
    text,
    tokensIn: Number(body?.usage?.prompt_tokens ?? 0),
    tokensOut: Number(body?.usage?.completion_tokens ?? 0),
  };
}

async function callOpenAi(model: string, prompt: string, apiKey: string): Promise<ProviderResult> {
  return callOpenAiCompatible("https://api.openai.com", model, prompt, apiKey, "OpenAI");
}

// LiteLLM (or any OpenAI-compatible gateway): one base URL can route Claude,
// GPT, Gemini, Groq, Azure, OpenRouter, etc. Keys for those vendors live on
// the LiteLLM server. Mock Ninja only needs LITELLM_BASE_URL and optionally
// LITELLM_API_KEY / master key for the proxy itself.
async function callLiteLlm(model: string, prompt: string, apiKey: string): Promise<ProviderResult> {
  const baseUrl = (Deno.env.get("LITELLM_BASE_URL") ?? "").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("LITELLM_BASE_URL is not configured");
  return callOpenAiCompatible(baseUrl, model, prompt, apiKey, "LiteLLM");
}

export function providerKeyName(provider: ProviderName): string {
  return provider === "gemini" ? "GEMINI_API_KEY" : provider === "openai" ? "OPENAI_API_KEY" : "LITELLM_API_KEY";
}

export function providerConfigured(provider: ProviderName): boolean {
  if (provider === "litellm") return Boolean((Deno.env.get("LITELLM_BASE_URL") ?? "").trim());
  return Boolean((Deno.env.get(providerKeyName(provider)) ?? "").trim());
}

export function configuredProviders(): Record<ProviderName, boolean> {
  return {
    gemini: providerConfigured("gemini"),
    openai: providerConfigured("openai"),
    litellm: providerConfigured("litellm"),
  };
}

export function isLegacyGeminiModelId(model: string): boolean {
  const value = model.trim().toLowerCase();
  return value.startsWith("gemini-") || value.startsWith("gemini/") || value.startsWith("models/gemini");
}

export function resolveReadySettings(settings: ProviderSettings): ProviderSettings | null {
  // This stack generates through LiteLLM. Use it whenever the gateway URL is present,
  // even if an older settings row still says gemini.
  if (providerConfigured("litellm")) {
    const saved = settings.model.trim();
    return {
      ...settings,
      provider: "litellm",
      model: !saved || isLegacyGeminiModelId(saved) ? DEFAULT_MODELS.litellm : saved,
    };
  }
  if (providerConfigured(settings.provider) && settings.provider !== "gemini") {
    return settings;
  }
  for (const provider of PROVIDER_NAMES) {
    if (provider === "gemini" || !providerConfigured(provider)) continue;
    return {
      ...settings,
      provider,
      model: settings.provider === provider ? settings.model : DEFAULT_MODELS[provider],
    };
  }
  return null;
}

export function missingProviderMessage(_selected: ProviderName): string {
  return "LiteLLM is not configured yet. Set LITELLM_BASE_URL (and LITELLM_API_KEY if your proxy needs it) in Coolify, then redeploy.";
}

export function callProvider(
  provider: ProviderName,
  model: string,
  prompt: string,
  apiKey: string,
): Promise<ProviderResult> {
  return provider === "gemini"
    ? callGemini(model, prompt, apiKey)
    : provider === "openai"
      ? callOpenAi(model, prompt, apiKey)
      : callLiteLlm(model, prompt, apiKey);
}

export function costPaise(tokensIn: number, tokensOut: number, settings: ProviderSettings): number {
  const raw = (tokensIn * settings.input_paise_per_million + tokensOut * settings.output_paise_per_million) / 1_000_000;
  return Math.ceil(raw);
}

const SKIP_MODEL = /(embed|whisper|tts|transcri|moderation|rerank|dall-e|image|audio|realtime)/i;

export interface LiteLlmModelList {
  models: string[];
  error: string | null;
}

function gatewayRoots(baseUrl: string): string[] {
  const trimmed = baseUrl.replace(/\/+$/, "");
  const withoutV1 = trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed;
  return Array.from(new Set([trimmed, withoutV1, `${withoutV1}/v1`]));
}

function collectModelIds(body: unknown): string[] {
  const ids: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) ids.push(value.trim());
  };
  if (Array.isArray(body)) {
    for (const row of body) {
      if (typeof row === "string") push(row);
      else if (row && typeof row === "object") {
        const item = row as { id?: unknown; model_name?: unknown; model?: unknown };
        push(item.id);
        push(item.model_name);
        push(item.model);
      }
    }
    return ids;
  }
  if (!body || typeof body !== "object") return ids;
  const record = body as { data?: unknown; models?: unknown };
  ids.push(...collectModelIds(record.data));
  ids.push(...collectModelIds(record.models));
  return ids;
}

async function fetchModelIds(url: string, apiKey: string): Promise<{ models: string[]; error: string | null }> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers["x-api-key"] = apiKey;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(4_000) });
  if (!response.ok) return { models: [], error: `LiteLLM ${url} responded with status ${response.status}` };
  const body = await response.json();
  const models = Array.from(new Set(collectModelIds(body).filter((id) => !SKIP_MODEL.test(id)))).sort((a, b) => a.localeCompare(b));
  return { models, error: models.length === 0 ? `LiteLLM ${url} returned no chat models` : null };
}

export async function listLiteLlmModelsDetailed(): Promise<LiteLlmModelList> {
  const baseUrl = (Deno.env.get("LITELLM_BASE_URL") ?? "").replace(/\/+$/, "");
  if (!baseUrl) return { models: [], error: "LITELLM_BASE_URL is not configured" };
  const apiKey = (Deno.env.get("LITELLM_API_KEY") ?? "").trim();
  const urls = gatewayRoots(baseUrl).flatMap((root) => [`${root}/models`, `${root}/model/info`]);
  let lastError = "LiteLLM model list is unavailable";
  for (const url of Array.from(new Set(urls))) {
    try {
      const result = await fetchModelIds(url, apiKey);
      if (result.models.length > 0) return { models: result.models, error: null };
      if (result.error) lastError = result.error;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "LiteLLM model list request failed";
    }
  }
  return { models: [], error: lastError };
}

export async function listLiteLlmModels(): Promise<string[]> {
  return (await listLiteLlmModelsDetailed()).models;
}

export function rankGatewayModel(id: string): number {
  const value = id.toLowerCase();
  if (SKIP_MODEL.test(value)) return -100;
  let score = 20;
  if (/(opus|gpt-5|o3-pro|o1-pro)/.test(value)) score = 100;
  else if (/(grok-4|xai\/grok)/.test(value)) score = 95;
  else if (/(gpt-4\.1(?!-mini)|sonnet-4|claude-4|grok-3)/.test(value)) score = 90;
  else if (/(gpt-4o(?!-mini)|sonnet)/.test(value)) score = 80;
  else if (/(gpt-4\.1-mini|o4-mini|o3-mini)/.test(value)) score = 60;
  else if (/(gpt-4o-mini|haiku|mini)/.test(value)) score = 40;
  if (isLegacyGeminiModelId(value) || value.includes("gemini")) score -= 50;
  return score;
}

export function recommendLiteLlmModel(models: string[], current?: string): string | null {
  const usable = models.filter((id) => rankGatewayModel(id) >= 0);
  const preferred = usable.filter((id) => !isLegacyGeminiModelId(id) && !id.toLowerCase().includes("gemini"));
  const pool = preferred.length > 0 ? preferred : usable;
  if (pool.length === 0) {
    const fallback = current?.trim();
    return fallback && !isLegacyGeminiModelId(fallback) ? fallback : DEFAULT_MODELS.litellm;
  }
  return [...pool].sort((a, b) => rankGatewayModel(b) - rankGatewayModel(a) || a.localeCompare(b))[0] ?? null;
}

function listedModelMatch(saved: string, models: string[]): string | null {
  if (!saved) return null;
  if (models.includes(saved)) return saved;
  const tail = saved.split("/").pop() ?? saved;
  return models.find((id) => id === tail || id.endsWith(`/${saved}`) || saved.endsWith(`/${id}`) || id.endsWith(`/${tail}`)) ?? null;
}

export function chooseLiteLlmModel(current: string, models: string[]): string {
  const saved = current.trim();
  if (models.length > 0) {
    const matched = listedModelMatch(saved, models);
    if (matched && !isLegacyGeminiModelId(matched)) return matched;
    if (saved && !isLegacyGeminiModelId(saved)) return saved;
    return recommendLiteLlmModel(models, saved) ?? DEFAULT_MODELS.litellm;
  }
  if (!saved || isLegacyGeminiModelId(saved)) return DEFAULT_MODELS.litellm;
  return saved;
}
