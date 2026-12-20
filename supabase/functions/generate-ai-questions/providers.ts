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

export const PROVIDER_NAMES: ProviderName[] = ["gemini", "openai", "litellm"];

const TIMEOUT_MS = 60_000;

async function callGemini(model: string, prompt: string, apiKey: string): Promise<ProviderResult> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`Gemini responded with status ${response.status}`);
  const body = await response.json();
  const text = body?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string" || text.length === 0) throw new Error("Gemini returned no text");
  return {
    text,
    tokensIn: Number(body?.usageMetadata?.promptTokenCount ?? 0),
    tokensOut: Number(body?.usageMetadata?.candidatesTokenCount ?? 0),
  };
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
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.7,
      response_format: { type: "json_object" },
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${label} responded with status ${response.status}`);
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
