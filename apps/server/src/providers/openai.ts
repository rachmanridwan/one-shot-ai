import { env } from "../env";
import { createLogger } from "../logger";
import type { CallOptions, LlmCall, LlmProvider } from "./types";

const log = createLogger("llm:openai");

/**
 * OpenAI-compatible chat-completions provider.
 *
 * One implementation covers OpenAI, OpenRouter, Groq, vLLM, llama.cpp and Ollama
 * because they all speak the same shape. Configuration decides which one:
 *
 *   LLM_PROVIDER=openai
 *   LLM_BASE_URL=https://api.openai.com/v1
 *   LLM_MODEL=gpt-4.1-mini
 *   LLM_API_KEY=…
 *
 * Structured output is requested via `response_format: json_schema` and the
 * result is parsed by the caller's Zod schema either way, so a server that
 * ignores the schema still cannot poison the database.
 *
 * NOTE: unverified without an API key. The `mock` provider is what the pipeline
 * is tested against; this one is the seam the provider bake-off plugs into.
 */
export class OpenAiProvider implements LlmProvider {
  readonly name = "openai";
  readonly model = env.LLM_MODEL;

  /**
   * Input tokens are estimated at 4 characters per token; output is assumed to
   * fill LLM_EST_OUTPUT_TOKENS, since the request sets no `max_tokens`. Deliberately
   * pessimistic: the guard should over-reserve a little rather than under-reserve.
   */
  estimateUsd(call: LlmCall): number {
    if (env.LLM_COST_PER_1K_TOKENS === 0) return 0;
    const inputTokens = Math.ceil((call.system.length + call.prompt.length) / 4);
    const tokens = inputTokens + env.LLM_EST_OUTPUT_TOKENS;
    return Number(((tokens / 1000) * env.LLM_COST_PER_1K_TOKENS).toFixed(6));
  }

  async generate<T>(call: LlmCall, parse: (raw: unknown) => T, options?: CallOptions) {
    if (!env.LLM_API_KEY) {
      throw new Error(
        "LLM_API_KEY is empty. Set it, or set LLM_PROVIDER=mock to run the pipeline without a provider.",
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);

    try {
      const response = await fetch(`${env.LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.LLM_API_KEY}`,
          // OpenAI documents Idempotency-Key on POSTs: a retried job re-sends the
          // same key and is not billed twice for the same completion.
          ...(options?.idempotencyKey
            ? { "idempotency-key": options.idempotencyKey }
            : {}),
        },
        body: JSON.stringify({
          model: env.LLM_MODEL,
          temperature: 0.7,
          messages: [
            { role: "system", content: call.system },
            { role: "user", content: call.prompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: call.schemaName,
              strict: false,
              schema: call.jsonSchema,
            },
          },
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `provider returned ${response.status}: ${body.slice(0, 400)}`,
        );
      }

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { total_tokens?: number };
      };

      const content = payload.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error("provider returned an empty completion");
      }

      const tokens = payload.usage?.total_tokens ?? Math.ceil(content.length / 4);
      const costUsd = (tokens / 1000) * env.LLM_COST_PER_1K_TOKENS;

      log.debug(`${call.task} used ${tokens} tokens`);

      return {
        data: parse(JSON.parse(content) as unknown),
        usage: {
          provider: this.name,
          model: env.LLM_MODEL,
          units: tokens,
          unitType: "tokens" as const,
          costUsd,
        },
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
