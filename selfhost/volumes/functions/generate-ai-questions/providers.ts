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

async function callOpenAiCompatible(
  baseUrl: string,
  model: string,
  prompt: string,
  apiKey: string,
  label: string,
): Promise<ProviderResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetch(openAiCompatibleUrl(baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) await readError(response, label);
  const body = await response.json();
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.length === 0) throw new Error(`${label} returned no text`);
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

export function resolveReadySettings(settings: ProviderSettings): ProviderSettings | null {
  // This stack generates through LiteLLM. Use it whenever the gateway URL is present,
  // even if an older settings row still says gemini.
  if (providerConfigured("litellm")) {
    return {
      ...settings,
      provider: "litellm",
      model: settings.model.trim() || DEFAULT_MODELS.litellm,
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

function modelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.endsWith("/v1") ? `${trimmed}/models` : `${trimmed}/v1/models`;
}

export async function listLiteLlmModels(): Promise<string[]> {
  const baseUrl = (Deno.env.get("LITELLM_BASE_URL") ?? "").replace(/\/+$/, "");
  if (!baseUrl) return [];
  const apiKey = (Deno.env.get("LITELLM_API_KEY") ?? "").trim();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const response = await fetch(modelsUrl(baseUrl), {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return [];
    const body = await response.json() as { data?: Array<{ id?: unknown }> };
    const ids = (body.data ?? [])
      .map((row) => (typeof row.id === "string" ? row.id.trim() : ""))
      .filter((id) => id.length > 0 && !SKIP_MODEL.test(id));
    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export function rankGatewayModel(id: string): number {
  const value = id.toLowerCase();
  if (SKIP_MODEL.test(value)) return -100;
  if (/(opus|gpt-5|o3-pro|o1-pro)/.test(value)) return 100;
  if (/(gpt-4\.1(?!-mini)|sonnet-4|claude-4|gemini-2\.5-pro|gemini-3.*pro)/.test(value)) return 90;
  if (/(gpt-4o(?!-mini)|sonnet|gemini-2\.0-pro)/.test(value)) return 80;
  if (/(gpt-4\.1-mini|o4-mini|o3-mini|gemini-2\.5-flash)/.test(value)) return 60;
  if (/(gpt-4o-mini|haiku|flash-lite|mini|flash)/.test(value)) return 40;
  return 20;
}

export function recommendLiteLlmModel(models: string[], current?: string): string | null {
  const usable = models.filter((id) => rankGatewayModel(id) >= 0);
  if (usable.length === 0) return current?.trim() || null;
  return [...usable].sort((a, b) => rankGatewayModel(b) - rankGatewayModel(a) || a.localeCompare(b))[0] ?? null;
}
