import type { QueueName } from "../queues";
import type { JobHandler } from "../handler";
import { llmHandler } from "./llm";
import { musicHandler, videoHandler, visualsHandler, voiceHandler } from "./media";
import { renderHandler } from "./render";
import { smokeHandler } from "./smoke";

/**
 * Queue → handler registry.
 *
 * Every capability from the PRD has a worker. `video` (AI motion clips) is
 * watched now, but disabled by default: it costs money per clip and renders
 * slower, so stills-plus-Ken-Burns stays the default path until asked for.
 */
export const HANDLERS: Partial<Record<QueueName, JobHandler>> = {
  llm: llmHandler,
  tts: voiceHandler,
  image: visualsHandler,
  music: musicHandler,
  video: videoHandler,
  system: smokeHandler,
  render: renderHandler,
};
