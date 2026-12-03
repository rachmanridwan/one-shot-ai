import type { Usage } from "@cg/shared";
import { env } from "../env";
import { createLogger } from "../logger";
import { BilledFailureError } from "../spend";
import type { CallOptions, LlmCall, LlmProvider } from "./types";

const log = createLogger("llm:openai");

/** Rough tokens-per-character ratio, used only when the reply has no usage block. */
const CHARS_PER_TOKEN = 4;

function priceUsd(inputTokens: number, outputTokens: number): number {
  return (
    (inputTokens / 1_000_000) * env.LLM_INPUT_USD_PER_1M +
    (outputTokens / 1_000_000) * env.LLM_OUTPUT_USD_PER_1M
  );
}

/**
 * OpenAI-compatible chat-completions provider.
 *
 * One implementation covers OpenAI, OpenRouter, Groq, vLLM, llama.cpp and Ollama
 * because they all speak the same shape. Configuration decides which one:
 *
 *   LLM_PROVIDER=openai
 *   LLM_BASE_URL=https://api.openai.com/v1
 *   LLM_MODEL=<exact model id>
 *   LLM_API_KEY=…
 *   LLM_INPUT_USD_PER_1M / LLM_OUTPUT_USD_PER_1M = prices from the pricing page
 *
 * Structured output is requested via `response_format: json_schema` and the
 * result is parsed by the caller's Zod schema either way, so a server that
 * ignores the schema still cannot poison the database.
 *
 * NOTE: unverified without an API key. The `mock` provider is what the pipeline
 * is tested against; field names here are expected to need a correction or two
 * against the first real response.
 */
export class OpenAiProvider implements LlmProvider {
  readonly name = "openai";
  readonly model = env.LLM_MODEL;

  /**
   * Input is estimated from the prompt length; output is assumed to fill the
   * full LLM_MAX_OUTPUT_TOKENS cap, which the request enforces. The guard
   * therefore reserves the worst case and the real bill can only be lower.
   */
  estimateUsd(call: LlmCall): number {
    const inputTokens = Math.ceil((call.system.length + call.prompt.length) / CHARS_PER_TOKEN);
    return Number(priceUsd(inputTokens, env.LLM_MAX_OUTPUT_TOKENS).toFixed(6));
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
          // Sent in case the endpoint honours it. Not relied on: the spend guard
          // in spend.ts is what keeps a retried job from overspending.
          ...(options?.idempotencyKey
            ? { "idempotency-key": options.idempotencyKey }
            : {}),
        },
        body: JSON.stringify({
          model: env.LLM_MODEL,
          ...(env.LLM_TEMPERATURE !== undefined ? { temperature: env.LLM_TEMPERATURE } : {}),
          // Hard cap on reply length; the budget estimate assumes exactly this.
          max_completion_tokens: env.LLM_MAX_OUTPUT_TOKENS,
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
        // Rejected requests (bad key, bad model, bad schema, rate limit) are not
        // billed, so this stays a plain error and the reservation is released.
        const body = await response.text().catch(() => "");
        throw new Error(`provider returned ${response.status}: ${body.slice(0, 400)}`);
      }

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string | null }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };

      const choice = payload.choices?.[0];
      const content = choice?.message?.content ?? "";

      // From here on the request was answered, so it was billed. Work out the
      // cost first, before anything can fail.
      const inputTokens =
        payload.usage?.prompt_tokens ??
        Math.ceil((call.system.length + call.prompt.length) / CHARS_PER_TOKEN);
      const outputTokens =
        payload.usage?.completion_tokens ?? Math.ceil(content.length / CHARS_PER_TOKEN);
      const usage: Usage = {
        provider: this.name,
        model: env.LLM_MODEL,
        units: inputTokens + outputTokens,
        unitType: "tokens",
        costUsd: priceUsd(inputTokens, outputTokens),
      };

      log.debug(`${call.task} used ${inputTokens} in + ${outputTokens} out tokens`);

      if (choice?.finish_reason === "length") {
        throw new BilledFailureError(
          `${call.task}: reply was cut off at LLM_MAX_OUTPUT_TOKENS=${env.LLM_MAX_OUTPUT_TOKENS}. ` +
            `Raise it if this keeps happening.`,
          usage,
        );
      }
      if (!content) {
        throw new BilledFailureError(`${call.task}: provider returned an empty reply`, usage);
      }

      let data: T;
      try {
        data = parse(JSON.parse(content) as unknown);
      } catch (error) {
        throw new BilledFailureError(
          `${call.task}: reply did not match the expected format: ${
            error instanceof Error ? error.message.slice(0, 300) : String(error)
          }`,
          usage,
          { cause: error },
        );
      }

      return { data, usage };
    } finally {
      clearTimeout(timeout);
    }
  }
}
