import { createCohereSseParser } from "./cohere-sse";
import { IMPORTED_PROVIDERS } from "./free-catalog.generated";

/**
 * Direct device-to-provider adapters. Nothing here talks to an ULTRON server:
 * requests go straight to the provider the user chose, through a transport that
 * is native HTTP on Android and fetch in a development browser.
 */
export type DirectProviderId = string;
/** `images` are the owner's pictures as data URLs; they are only ever sent to a model that can see them. */
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string; images?: string[] };

export const MAX_IMAGES_PER_MESSAGE = 4;
/** About 1 MB of picture once decoded. The app already limits attachments, this is the last line of defence. */
export const MAX_IMAGE_DATA_URL_CHARS = 1_400_000;
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Accepts only raster pictures held as base64 data. SVG, HTML and remote addresses are never treated as pictures. */
export function parseImageDataUrl(url: unknown): { mime: string; data: string } | null {
  if (typeof url !== "string" || url.length > MAX_IMAGE_DATA_URL_CHARS) return null;
  const match = IMAGE_DATA_URL.exec(url);
  return match ? { mime: match[1] as string, data: match[2] as string } : null;
}

/** Said to a model that cannot see pictures, so it admits that instead of inventing what the picture shows. */
export const IMAGE_NOT_SHOWN_NOTE = "[A picture was attached, but this model cannot see pictures, so it was not sent. Say that you cannot see it instead of guessing what it shows.]";

function userPictures(message: ChatMessage): Array<{ url: string; mime: string; data: string }> {
  if (message.role !== "user" || !Array.isArray(message.images)) return [];
  const out: Array<{ url: string; mime: string; data: string }> = [];
  for (const url of message.images) {
    const parsed = parseImageDataUrl(url);
    if (parsed) out.push({ url, ...parsed });
    if (out.length >= MAX_IMAGES_PER_MESSAGE) break;
  }
  return out;
}

type OpenAiPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/** The message list in OpenAI shape. The app's own `images` field is never passed on: pictures become image parts, or a note. */
export function openAiMessages(messages: ChatMessage[], canSeeImages: boolean): Array<{ role: string; content: string | OpenAiPart[] }> {
  return messages.map((message) => {
    const pictures = userPictures(message);
    if (!pictures.length) return { role: message.role, content: message.content };
    if (!canSeeImages) return { role: message.role, content: (message.content.trim() ? message.content + "\n\n" : "") + IMAGE_NOT_SHOWN_NOTE };
    const parts: OpenAiPart[] = [];
    if (message.content.trim()) parts.push({ type: "text", text: message.content });
    for (const picture of pictures) parts.push({ type: "image_url", image_url: { url: picture.url } });
    return { role: message.role, content: parts };
  });
}

export type ProviderRequest = { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: string };
/** `body` holds the response text for plain requests and the error text for failed streams; it is empty for a successful stream. */
export type ProviderResponse = { status: number; body: string; retryAfterMs: number | null };
export type ProviderTransport = {
  request(req: ProviderRequest, signal?: AbortSignal): Promise<ProviderResponse>;
  /** Calls onChunk with raw response text only when the status is 2xx; a failed status returns its error text in `body`. */
  stream(req: ProviderRequest, onChunk: (text: string) => void, signal?: AbortSignal): Promise<ProviderResponse>;
};

type ProviderConfig = {
  label: string;
  modelsUrl: string;
  chatUrl: string;
  format: "openai" | "cohere" | "gemini";
  headers?: Record<string, string>;
  /** "official" providers are first-party or established gateways; "community" ones are third-party free gateways that receive your prompts. */
  tier?: "official" | "community";
  /** How the key is sent. Default is a Bearer token. Gemini uses x-goog-api-key so new AQ. keys work. */
  auth?: "bearer" | "x-goog-api-key";
  /** An authenticated call that proves the token is valid, for providers whose model list is public. */
  verifyUrl?: string;
  /** Client-side format check that rejects an obviously wrong key before it is sent anywhere. */
  keyPattern?: RegExp;
};

const HAND_WRITTEN_PROVIDERS: Record<DirectProviderId, ProviderConfig> = {
  openrouter: {
    label: "OpenRouter", format: "openai",
    modelsUrl: "https://openrouter.ai/api/v1/models",
    chatUrl: "https://openrouter.ai/api/v1/chat/completions",
    headers: { "HTTP-Referer": "https://github.com/luokai25/ultran", "X-Title": "ULTRON" },
  },
  mistral: {
    label: "Mistral", format: "openai",
    modelsUrl: "https://api.mistral.ai/v1/models",
    chatUrl: "https://api.mistral.ai/v1/chat/completions",
  },
  cerebras: {
    label: "Cerebras", format: "openai",
    modelsUrl: "https://api.cerebras.ai/v1/models",
    chatUrl: "https://api.cerebras.ai/v1/chat/completions",
  },
  groq: {
    label: "Groq", format: "openai",
    modelsUrl: "https://api.groq.com/openai/v1/models",
    chatUrl: "https://api.groq.com/openai/v1/chat/completions",
  },
  cohere: {
    label: "Cohere", format: "cohere",
    modelsUrl: "https://api.cohere.com/v2/models?endpoint=chat&limit=100",
    chatUrl: "https://api.cohere.com/v2/chat",
  },
  // Native Gemini API. Google's new AQ. keys are rejected by the OpenAI-compatible endpoint but accepted here, and AIza keys work too.
  google_ai_studio: {
    label: "Google AI Studio", format: "gemini", auth: "x-goog-api-key",
    modelsUrl: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
    chatUrl: "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse",
  },
  // Hugging Face Inference Providers: one OpenAI-compatible router; free signed-in quota. The public model list does not prove the token, so whoami-v2 does.
  huggingface: {
    label: "Hugging Face", format: "openai",
    verifyUrl: "https://huggingface.co/api/whoami-v2",
    modelsUrl: "https://router.huggingface.co/v1/models",
    chatUrl: "https://router.huggingface.co/v1/chat/completions",
    keyPattern: /^hf_[A-Za-z0-9]{16,}$/,
  },
  // NVIDIA NIM hosted catalog (build.nvidia.com): free developer credits, nvapi- keys.
  nvidia: {
    label: "NVIDIA NIM", format: "openai",
    modelsUrl: "https://integrate.api.nvidia.com/v1/models",
    chatUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    keyPattern: /^nvapi-[A-Za-z0-9_-]{16,}$/,
  },
  // Z.ai (Zhipu GLM), international endpoint: the GLM "-flash" models are free.
  zhipu: {
    label: "Z.ai (GLM)", format: "openai",
    modelsUrl: "https://api.z.ai/api/paas/v4/models",
    chatUrl: "https://api.z.ai/api/paas/v4/chat/completions",
  },
  // Ollama Cloud: the free plan allows cloud-hosted models with usage caps.
  ollama_cloud: {
    label: "Ollama Cloud", format: "openai",
    modelsUrl: "https://ollama.com/v1/models",
    chatUrl: "https://ollama.com/v1/chat/completions",
  },
};

/** Every OpenAI-compatible chat gateway imported from the freellmapi catalogue, built from its base URL. */
function importedConfigs(): Record<DirectProviderId, ProviderConfig> {
  const out: Record<DirectProviderId, ProviderConfig> = {};
  for (const provider of IMPORTED_PROVIDERS) {
    out[provider.id] = {
      label: provider.label, format: "openai", tier: provider.tier,
      modelsUrl: `${provider.base}/models`, chatUrl: `${provider.base}/chat/completions`,
    };
  }
  return out;
}

/** Hand-written adapters win over imported ones with the same id. */
export const DIRECT_PROVIDERS: Record<DirectProviderId, ProviderConfig> = { ...importedConfigs(), ...HAND_WRITTEN_PROVIDERS };

export function providerConfig(id: DirectProviderId): ProviderConfig {
  const config = DIRECT_PROVIDERS[id];
  if (!config) throw new Error(`Unknown provider "${id}".`);
  return config;
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  constructor(status: number, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = "ProviderHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const NON_CHAT_MODEL = /embed|moderation|whisper|audio|tts|speech|transcri|live|realtime|bidi|image|rerank|classify/i;

/** Accepts OpenAI-style `{ data: [{ id }] }` and Cohere/Google-style `{ models: [{ name }] }` model lists. */
export function parseModelList(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { data?: unknown; models?: unknown };
  const rows = Array.isArray(payload) ? payload : Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  const ids = rows.flatMap((item): string[] => {
    if (!item || typeof item !== "object") return [];
    const row = item as { id?: unknown; name?: unknown; supportedGenerationMethods?: unknown };
    if (Array.isArray(row.supportedGenerationMethods) && !row.supportedGenerationMethods.includes("generateContent")) return [];
    const id = String(row.id ?? row.name ?? "").replace(/^models\//, "").trim();
    if (!id || id.length > 180 || NON_CHAT_MODEL.test(id)) return [];
    return [id];
  });
  return [...new Set(ids)].sort();
}

export function parseRetryAfterMs(value: string | null | undefined): number | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

export function extractProviderError(body: string): string {
  const text = body.trim();
  if (!text) return "";
  try {
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown };
    const error = parsed.error;
    const message = typeof error === "string" ? error
      : error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message
      : typeof parsed.message === "string" ? parsed.message
      : typeof parsed.detail === "string" ? parsed.detail : "";
    if (message) return message.slice(0, 400);
  } catch { /* not JSON; fall through to the raw text */ }
  return text.slice(0, 400);
}

function failure(response: ProviderResponse): ProviderHttpError {
  return new ProviderHttpError(response.status, extractProviderError(response.body) || `HTTP ${response.status}`, response.retryAfterMs);
}

function authHeaders(config: ProviderConfig, apiKey: string): Record<string, string> {
  return config.auth === "x-goog-api-key" ? { "x-goog-api-key": apiKey } : { Authorization: `Bearer ${apiKey}` };
}

export function buildModelsRequest(provider: DirectProviderId, apiKey: string): ProviderRequest {
  const config = providerConfig(provider);
  return { url: config.modelsUrl, method: "GET", headers: { ...authHeaders(config, apiKey), Accept: "application/json", ...(config.headers ?? {}) } };
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

/** Gemini wants system text separately and strictly "user"/"model" turns; consecutive turns of one role are merged. */
export function toGeminiContents(messages: ChatMessage[], canSeeImages = false): { systemInstruction?: { parts: Array<{ text: string }> }; contents: Array<{ role: "user" | "model"; parts: GeminiPart[] }> } {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents: Array<{ role: "user" | "model"; parts: GeminiPart[] }> = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    const pictures = userPictures(message);
    const text = pictures.length && !canSeeImages ? (message.content.trim() ? message.content + "\n\n" : "") + IMAGE_NOT_SHOWN_NOTE : message.content;
    const role = message.role === "assistant" ? "model" : "user";
    const textPart: GeminiPart[] = text.trim() ? [{ text }] : [];
    const pictureParts: GeminiPart[] = canSeeImages ? pictures.map((p) => ({ inlineData: { mimeType: p.mime, data: p.data } })) : [];
    if (!textPart.length && !pictureParts.length) continue;
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      const first = last.parts[0];
      if (textPart.length && first && "text" in first) first.text += "\n\n" + text;
      else if (textPart.length) last.parts.unshift(...textPart);
      last.parts.push(...pictureParts);
    } else contents.push({ role, parts: [...textPart, ...pictureParts] });
  }
  if (!contents.length || contents[0]!.role !== "user") contents.unshift({ role: "user", parts: [{ text: system ? "Begin." : "Hello." }] });
  return { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents };
}

export type ChatParams = { model: string; messages: ChatMessage[]; maxTokens: number; temperature: number; /** Whether this model can see pictures. Without it, pictures are never sent. */ canSeeImages?: boolean };

export function buildChatRequest(provider: DirectProviderId, apiKey: string, params: ChatParams): ProviderRequest {
  const config = providerConfig(provider);
  const maxTokens = Math.max(64, Math.min(16_384, Math.trunc(Number(params.maxTokens)) || 2048));
  const temperature = Math.max(0, Math.min(2, Number.isFinite(Number(params.temperature)) ? Number(params.temperature) : 0.3));
  if (config.format === "gemini") {
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(params.model)) throw new Error("That Gemini model name is not valid.");
    return {
      url: config.chatUrl.replace("{model}", params.model),
      method: "POST",
      headers: { ...authHeaders(config, apiKey), "Content-Type": "application/json", Accept: "text/event-stream", ...(config.headers ?? {}) },
      body: JSON.stringify({ ...toGeminiContents(params.messages, params.canSeeImages === true), generationConfig: { maxOutputTokens: maxTokens, temperature } }),
    };
  }
  return {
    url: config.chatUrl,
    method: "POST",
    headers: {
      ...authHeaders(config, apiKey),
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      ...(config.headers ?? {}),
    },
    body: JSON.stringify({ model: params.model, messages: openAiMessages(params.messages, params.canSeeImages === true), stream: true, max_tokens: maxTokens, temperature }),
  };
}

type OpenAiEvent = {
  choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown }; text?: unknown }>;
  error?: string | { message?: string };
  message?: string;
};

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join("");
  return "";
}

/** Incremental decoder for an OpenAI-compatible SSE stream. Safe against chunk boundaries that split a line. */
export function createOpenAiSseDecoder(): { push(chunk: string, final?: boolean): string[] } {
  let buffer = "";
  const parseLine = (rawLine: string): string[] => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line.startsWith("data:")) return []; // comments such as ": OPENROUTER PROCESSING" and blank lines
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") return [];
    let event: OpenAiEvent;
    try { event = JSON.parse(raw) as OpenAiEvent; }
    catch { throw new Error("The provider sent an invalid event in the model stream."); }
    if (event.error) throw new Error(typeof event.error === "string" ? event.error : event.error.message ?? "Provider generation failed.");
    const choice = event.choices?.[0];
    const token = textOf(choice?.delta?.content) || textOf(choice?.message?.content) || textOf(choice?.text);
    return token ? [token] : [];
  };
  return {
    push(chunk: string, final = false): string[] {
      buffer += chunk;
      const tokens: string[] = [];
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        tokens.push(...parseLine(buffer.slice(0, newline)));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
      if (final && buffer.length) { tokens.push(...parseLine(buffer)); buffer = ""; }
      return tokens;
    },
  };
}

/** Incremental decoder for Gemini's streamGenerateContent SSE (`alt=sse`). */
export function createGeminiSseDecoder(): { push(chunk: string, final?: boolean): string[] } {
  let buffer = "";
  const parseLine = (rawLine: string): string[] => {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line.startsWith("data:")) return [];
    const raw = line.slice(5).trim();
    if (!raw) return [];
    let event: { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown; thought?: unknown }> }; finishReason?: string }>; promptFeedback?: { blockReason?: string }; error?: { message?: string } };
    try { event = JSON.parse(raw); } catch { throw new Error("The provider sent an invalid event in the model stream."); }
    if (event.error) throw new Error(event.error.message ?? "Gemini generation failed.");
    if (event.promptFeedback?.blockReason) throw new Error(`Gemini blocked this prompt (${event.promptFeedback.blockReason}).`);
    const parts = event.candidates?.[0]?.content?.parts ?? [];
    const text = parts.filter((part) => part.thought !== true).map((part) => (typeof part.text === "string" ? part.text : "")).join("");
    return text ? [text] : [];
  };
  return {
    push(chunk: string, final = false): string[] {
      buffer += chunk;
      const tokens: string[] = [];
      let newline = buffer.indexOf("\n");
      while (newline >= 0) { tokens.push(...parseLine(buffer.slice(0, newline))); buffer = buffer.slice(newline + 1); newline = buffer.indexOf("\n"); }
      if (final && buffer.length) { tokens.push(...parseLine(buffer)); buffer = ""; }
      return tokens;
    },
  };
}

export function createChatStreamDecoder(provider: DirectProviderId): { push(chunk: string, final?: boolean): string[] } {
  const format = providerConfig(provider).format;
  return format === "cohere" ? createCohereSseParser() : format === "gemini" ? createGeminiSseDecoder() : createOpenAiSseDecoder();
}

/** Verifies a key against the provider's own model endpoint and returns the chat-capable model ids. */
export async function verifyProviderKey(provider: DirectProviderId, apiKey: string, transport: ProviderTransport, signal?: AbortSignal): Promise<string[]> {
  const config = providerConfig(provider);
  if (config.keyPattern && !config.keyPattern.test(apiKey)) throw new ProviderHttpError(401, `This does not look like a ${config.label} key.`);
  const modelsRequest = buildModelsRequest(provider, apiKey);
  if (config.verifyUrl) {
    const proof = await transport.request({ ...modelsRequest, url: config.verifyUrl }, signal);
    if (proof.status < 200 || proof.status >= 300) throw failure(proof);
  }
  const response = await transport.request(modelsRequest, signal);
  if (response.status < 200 || response.status >= 300) throw failure(response);
  let payload: unknown;
  try { payload = JSON.parse(response.body); }
  catch { throw new ProviderHttpError(502, `${providerConfig(provider).label} returned an unreadable model list.`); }
  return parseModelList(payload);
}

/** Streams one chat completion straight from the provider. Returns the full text; throws ProviderHttpError for HTTP failures. */
export async function streamProviderChat(
  provider: DirectProviderId,
  apiKey: string,
  params: ChatParams,
  transport: ProviderTransport,
  onToken: (token: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const decoder = createChatStreamDecoder(provider);
  let content = "";
  const emit = (tokens: string[]): void => { for (const token of tokens) { content += token; onToken(token); } };
  const response = await transport.stream(buildChatRequest(provider, apiKey, params), (chunk) => emit(decoder.push(chunk, false)), signal);
  if (response.status < 200 || response.status >= 300) throw failure(response);
  emit(decoder.push("", true));
  return content;
}
