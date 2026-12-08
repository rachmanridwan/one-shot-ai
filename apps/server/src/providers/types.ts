import type {
  Angle,
  Hook,
  LlmSettings,
  ModelOption,
  Project,
  ProjectStyles,
  Scene,
  Usage,
} from "@cg/shared";
import type { LlmTask } from "@cg/shared";

/**
 * Capability adapters.
 *
 * Every provider is behind `generate(input) -> { data, usage }`, per the PRD.
 * The point of the interface is that the worker never knows which vendor is
 * answering, and the usage log is populated in one place.
 */

/** What a task needs to know about the project it is working on. */
export interface PipelineContext {
  project: Project;
  /** The project's style choices, resolved. An unset choice is null (the plain default). */
  styles: ProjectStyles;
  /** The written method the project follows, if any. Its text goes ahead of the task's own instructions. */
  workflow?: { id: string; name: string; instructions: string } | null;
  /** Clips projects: limits the clip plan must respect. */
  clips?: { maxSeconds: number } | null;
  /** Present from step 3 onward. */
  angle?: Angle | null;
  /** Present from step 4 onward. */
  hook?: Hook | null;
  /** Present for review and packaging. */
  scenes?: Scene[];
}

export interface LlmCall {
  task: LlmTask;
  system: string;
  prompt: string;
  /** JSON Schema handed to providers that support structured output. */
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  /**
   * The same information the prompt is built from, in structured form. Real
   * providers ignore it; the mock provider uses it to produce coherent output
   * without pretending to be a language model.
   */
  context: PipelineContext;
  /**
   * The model, prices and generation settings to use for this call: the saved
   * settings layered over `.env`, resolved once per job. A provider falls back to
   * `.env` when this is absent (self-tests).
   */
  config?: LlmSettings;
}

export interface LlmResponse<T> {
  data: T;
  usage: Usage;
}

/**
 * Per-call metadata that is not part of the provider's input.
 *
 * `idempotencyKey` is stable across retries of the same job item, so a vendor
 * that honours `Idempotency-Key` charges once for work that was retried.
 */
export interface CallOptions {
  idempotencyKey: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  /**
   * What this call is expected to cost, before it is made. The spend guard
   * reserves it; a provider that costs nothing leaves this out.
   */
  estimateUsd?(call: LlmCall): number;
  /** Models the account can use, for the settings screen. Omitted by the mock. */
  listModels?(): Promise<ModelOption[]>;
  generate<T>(
    call: LlmCall,
    parse: (raw: unknown) => T,
    options?: CallOptions,
  ): Promise<LlmResponse<T>>;
}
