import type { AppConfig } from "../../shared/config.js";
import { HttpChatProvider, NoopProvider, type AiProvider } from "./provider.js";

/**
 * Build the contextual AI provider from configuration.
 *
 * The default is the Noop provider, which makes the AI layer a genuine no-op:
 * the system runs on deterministic rules alone. When AI_ENABLED=true AND an
 * API key / base URL is configured, an HTTP provider is returned. If AI is
 * requested but not fully configured we return Noop (and log a warning) rather
 * than throwing - an unconfigured AI layer must never crash the worker.
 */
export function buildProvider(cfg: AppConfig, onWarn?: (msg: string) => void): { provider: AiProvider; enabled: boolean; model: string } {
  if (!cfg.AI_ENABLED) return { provider: new NoopProvider(), enabled: false, model: "none" };
  if (cfg.AI_PROVIDER === "noop") return { provider: new NoopProvider(), enabled: false, model: "none" };
  const baseUrl = cfg.AI_BASE_URL;
  if (!baseUrl && !cfg.AI_API_KEY) {
    onWarn?.("AI_ENABLED=true but no AI_BASE_URL/AI_API_KEY configured; falling back to deterministic-only");
    return { provider: new NoopProvider(), enabled: false, model: "none" };
  }
  const provider = new HttpChatProvider({
    name: cfg.AI_PROVIDER,
    baseUrl: baseUrl ?? "https://api.openai.com/v1",
    apiKey: cfg.AI_API_KEY,
  });
  return { provider, enabled: true, model: cfg.AI_MODEL };
}
