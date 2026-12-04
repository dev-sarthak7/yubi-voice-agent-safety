/**
 * Provider-independent AI interface.
 *
 * The contextual layer must never be a hard dependency: if no provider is
 * configured, a call fails, or a response is malformed, the system keeps working
 * on deterministic findings alone (invariant #9). We therefore define a tiny
 * interface and provide a Noop implementation plus an HTTP implementation that
 * speaks the OpenAI-compatible chat-completions shape (works with any compatible
 * base URL). Nothing here hard-requires a paid API.
 */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ProviderRequest {
  model: string;
  messages: ChatMessage[];
  timeoutMs: number;
  /** Ask the provider for JSON-only output where supported. */
  jsonMode?: boolean;
}

export interface ProviderResponse {
  content: string;
  model: string;
  raw?: unknown;
}

export interface AiProvider {
  readonly name: string;
  /** Throws on transport/timeout failure; returns raw text on success. */
  complete(req: ProviderRequest): Promise<ProviderResponse>;
}

/** Always-available fallback used when AI is disabled or unconfigured. */
export class NoopProvider implements AiProvider {
  readonly name = "noop";
  async complete(): Promise<ProviderResponse> {
    throw new Error("AI provider disabled");
  }
}

export interface HttpProviderOptions {
  name: string;
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

/**
 * Minimal OpenAI-compatible provider. Deliberately small and dependency-free
 * (uses global fetch). Timeouts are enforced with AbortController so a hung
 * provider can never wedge a worker.
 */
export class HttpChatProvider implements AiProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HttpProviderOptions) {
    this.name = opts.name;
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.apiKey = opts.apiKey;
    this.extraHeaders = opts.extraHeaders ?? {};
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async complete(req: ProviderRequest): Promise<ProviderResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          ...this.extraHeaders,
        },
        body: JSON.stringify({
          model: req.model,
          messages: req.messages,
          temperature: 0,
          ...(req.jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`provider HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
      };
      const content = json.choices?.[0]?.message?.content ?? "";
      return { content, model: json.model ?? req.model, raw: json };
    } finally {
      clearTimeout(timer);
    }
  }
}
