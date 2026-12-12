import { createGroq } from "@ai-sdk/groq";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { log } from "@/lib/api";
import { mockModel } from "@/lib/ai/mock-model";

// Primary: Groq openai/gpt-oss-120b, then openai/gpt-oss-20b, then the deterministic mock.
// With AI_ENABLED=false or no GROQ_API_KEY the mock is used directly (tests, offline demos).
export const PRIMARY_MODEL = process.env.AI_MODEL || "openai/gpt-oss-120b";
export const FALLBACK_MODEL = process.env.AI_FALLBACK_MODEL || "openai/gpt-oss-20b";

/** Try each model in order; move to the next one if a call fails before it starts streaming. */
export function withFallback(models: LanguageModelV4[]): LanguageModelV4 {
  async function attempt<T>(call: (m: LanguageModelV4) => PromiseLike<T>): Promise<T> {
    let lastError: unknown;
    for (const m of models) {
      try {
        return await call(m);
      } catch (err) {
        lastError = err;
        log("warn", "assistant model failed, trying the next one", { model: m.modelId, error: String(err).slice(0, 200) });
      }
    }
    throw lastError;
  }
  return {
    specificationVersion: "v4",
    provider: "fincore-fallback",
    modelId: models.map((m) => m.modelId).join(" > "),
    supportedUrls: {},
    doGenerate: (options) => attempt((m) => m.doGenerate(options)),
    doStream: (options) => attempt((m) => m.doStream(options)),
  };
}

export function aiEnabled(): boolean {
  return process.env.AI_ENABLED !== "false" && Boolean(process.env.GROQ_API_KEY);
}

export function assistantModel(): LanguageModelV4 {
  if (!aiEnabled()) return mockModel;
  const groq = createGroq();
  return withFallback([groq(PRIMARY_MODEL), groq(FALLBACK_MODEL), mockModel]);
}
