import {
  FORMAT_SPECS,
  WORDS_PER_SECOND,
  SPEECH_WORDS_PER_SECOND,
  angleSetDraftSchema,
  clipPlanDraftSchema,
  countWords,
  criteriaFor,
  describeBeats,
  hookSetDraftSchema,
  packagingDraftSchema,
  reviewDraftSchema,
  scriptDraftSchema,
  workflowPreamble,
  type LlmTask,
} from "@cg/shared";
import { z } from "zod";
import type { LlmCall, PipelineContext } from "./providers/types";

/**
 * Prompts.
 *
 * The numbers here come from `FORMAT_SPECS`, never from prose — the model is told
 * the same word and scene budget the rest of the app validates against, so a
 * generation that ignores the budget fails validation instead of quietly
 * producing a 40-second "60 second" video.
 */

const OUTPUT_RULES = `Return only JSON matching the provided schema. No prose, no markdown fences.
Every field is required unless the schema marks it nullable.`;

const DRAFT_SCHEMAS = {
  angles: angleSetDraftSchema,
  hooks: hookSetDraftSchema,
  script: scriptDraftSchema,
  review: reviewDraftSchema,
  packaging: packagingDraftSchema,
  clip_plan: clipPlanDraftSchema,
} as const satisfies Record<LlmTask, z.ZodType>;

function jsonSchemaFor(task: LlmTask): Record<string, unknown> {
  try {
    return z.toJSONSchema(DRAFT_SCHEMAS[task]) as Record<string, unknown>;
  } catch {
    // A provider that cannot read the schema will still be parsed by Zod.
    return { type: "object" };
  }
}

function projectBrief(ctx: PipelineContext): string {
  const { project, styles } = ctx;
  const spec = FORMAT_SPECS[project.durationFormat];
  const contentType = styles.contentType?.payload ?? null;

  // A content type replaces the one-line structure for the chosen duration with its own
  // parts, and may ask for extra details the person filled in.
  const structure = contentType
    ? `Kind of video: ${styles.contentType?.name}\nStructure: build the video from these parts, in order, giving each roughly its share of the running time:\n${describeBeats(contentType.beats)}`
    : `Structure: ${spec.structure}`;
  const extraDetails = (contentType?.inputs ?? [])
    .map((input) => {
      const value = project.contentInputs[input.key];
      return value ? `${input.label}: ${value}` : null;
    })
    .filter(Boolean)
    .join("\n");

  return [
    `Topic: ${project.topic}`,
    project.notes ? `Notes: ${project.notes}` : null,
    extraDetails || null,
    styles.tone ? `Tone of voice: ${styles.tone.payload.instruction}` : null,
    `Target length: ${spec.seconds}s (${spec.label})`,
    `Narration budget: ${spec.narrationWords[0]}–${spec.narrationWords[1]} words, at ${WORDS_PER_SECOND} words/second`,
    `Scene count: ${spec.scenes[0]}–${spec.scenes[1]}`,
    structure,
    `Platform: ${project.platform}, aspect ${project.aspectRatio}`,
    `Goal: ${project.goal}`,
    `Language: ${project.language === "id" ? "Bahasa Indonesia" : "English"} — write narration, spoken lines, on-screen text, titles, captions and hashtags in this language`,
    // Visual descriptions become prompts for an image model, which understands
    // English far better than Indonesian. Only what the viewer hears or reads
    // is in the project language.
    `Visual descriptions (visualDesc, visualIdea) are image-generation prompts: always write them in English, whatever the language above`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildCall(task: LlmTask, context: PipelineContext): LlmCall {
  const brief = projectBrief(context);
  const spec = FORMAT_SPECS[context.project.durationFormat];
  const contentType = context.styles.contentType?.payload ?? null;
  const skipHook = contentType?.skipHook ?? false;

  let system: string;
  let prompt: string;

  switch (task) {
    case "angles":
      system = `You are a short-form video strategist. You produce angles that are specific, arguable and shootable — never generic topic restatements. ${OUTPUT_RULES}`;
      prompt = `${brief}

Produce 5 distinct angles for this video. Each angle is one line a viewer would recognise as a promise.
Each must name the framing (contrarian, list, story, myth, how-to) implicitly through its wording.
Include a one-sentence rationale explaining why that angle suits a ${spec.seconds}-second video on this platform.`;
      break;

    case "hooks":
      system = `You write opening lines for short-form video. A hook is spoken in under three seconds and describes the first shot. ${OUTPUT_RULES}`;
      prompt = `${brief}

Chosen angle: ${context.angle?.text ?? "(none selected)"}

Write 4 hooks. For each:
- spokenLine: what the viewer hears. Eight words or fewer. No greeting, no "in this video".
- visualIdea: the first shot, in English, described concretely enough to use as an image prompt.
- onScreenText: 2–4 uppercase words burned onto the opening frame, or null.`;
      break;

    case "script":
      system = `You write audio/visual scripts for short-form video. Narration is spoken aloud; visualDesc describes what is on screen. ${OUTPUT_RULES}`;
      prompt = `${brief}

Angle: ${context.angle?.text ?? "(none)"}
${skipHook ? "" : `Hook line: ${context.hook?.spokenLine ?? "(none)"}\nOpening visual: ${context.hook?.visualIdea ?? "(none)"}\n`}
Write the full script as ${spec.scenes[0]}–${spec.scenes[1]} scenes.
LENGTH IS A HARD LIMIT: the narration of ALL scenes added together must total ${spec.narrationWords[0]}–${spec.narrationWords[1]} words (aim for about ${Math.round((spec.narrationWords[0] + spec.narrationWords[1]) / 2)}), which is about ${Math.round(spec.narrationWords[0] / spec.scenes[1])}–${Math.round(spec.narrationWords[1] / spec.scenes[0])} words per scene. Scripts routinely come out too long, so write tight: short sentences, one idea per scene, no filler. Going over is a failure; shorter is better than longer.
Rules:
${
  skipHook
    ? "- There is no separate hook line: open straight into the story."
    : "- Scene 1 uses the hook line verbatim as its narration."
}${
  contentType
    ? "\n- Set each scene's beat to the name of the part it belongs to, exactly as written in the structure above, and keep the scenes in the order of the parts."
    : ""
}
- Each scene's narration is spoken text only — no stage directions, no speaker labels.
- Each visualDesc is a self-contained image prompt, written in English: subject, framing, lighting. Do not describe an art style; a shared style is added to every scene automatically.
- onScreenText only where it genuinely helps; otherwise null.
- estSeconds is that scene's narration length divided by ${WORDS_PER_SECOND}, rounded to one decimal.`;
      break;

    case "review":
      system = `You are a ruthless short-form video editor reviewing a script before money is spent producing it. You score honestly and only suggest edits that can be applied to a specific scene. ${OUTPUT_RULES}`;
      prompt = `${brief}

Script:
${(context.scenes ?? [])
  .map(
    (scene, i) =>
      `${i + 1}. [${scene.estSeconds.toFixed(1)}s] narration: ${scene.narration}\n   visual: ${scene.visualDesc}`,
  )
  .join("\n")}

Measured by a program (do not recount; these are exact): ${(context.scenes ?? []).reduce((sum, scene) => sum + countWords(scene.narration), 0)} narration words in total against a budget of ${spec.narrationWords[0]}–${spec.narrationWords[1]}, about ${(context.scenes ?? []).reduce((sum, scene) => sum + scene.estSeconds, 0).toFixed(1)} seconds against a ${spec.seconds}s target.

Score each criterion 1–10: ${criteriaFor(contentType, { usesChapters: spec.usesChapters }).join(", ")}.
The scores object must have exactly one entry per criterion, using these names as its keys. Judge each by its plain meaning for this kind of video.
Then give up to 4 suggestions. Each suggestion names one of those criteria, states the specific problem, and gives the replacement text or the exact cut. Set sceneOrder to the 1-based position of the scene it targets, or null.
Leave costEstimateUsd null; the cost is calculated separately.`;
      break;

    case "clip_plan": {
      const { project } = context;
      const maxSeconds = context.clips?.maxSeconds ?? 15;
      const rate = SPEECH_WORDS_PER_SECOND[project.language];
      const maxWords = Math.max(4, Math.floor((maxSeconds - 1) * rate));
      system = `You plan short talking video clips from dialogue that a person wrote. You split the dialogue into clips and write the video prompt for each clip. You never change, add, drop or reorder a word of the dialogue. ${OUTPUT_RULES}`;
      prompt = [
        `Topic: ${project.topic}`,
        project.notes ? `Notes: ${project.notes}` : null,
        `Language of the dialogue: ${project.language === "id" ? "Bahasa Indonesia" : "English"}`,
        `Platform: ${project.platform}, aspect ${project.aspectRatio}`,
        `Dialogue, exactly as written, to be spoken in this order:`,
        `"""\n${project.dialogue}\n"""`,
        ``,
        `Split the dialogue into clips of at most ${maxSeconds} seconds each. A voice speaks about ${rate} words per second, so one clip holds at most about ${maxWords} words. Split only at sentence or phrase boundaries, use as few clips as possible, and keep each clip's words together. Across all clips the words must be exactly the dialogue above, in order. Do not change spelling, wording or the language of any word.`,
        `For each clip give:`,
        `- dialogue: the words spoken in this clip, copied exactly.`,
        `- clipPrompt: the video prompt for this one clip, in English. Describe the location (the same in every clip), the character's performance and body language, the camera angle or angles with clear cuts, and what physically happens. Refer to the reference pictures as @Image1, @Image2 and so on, and to the voice as @Audio1. Do NOT write the dialogue into clipPrompt: it is added separately. Do not ask for pauses inside sentences; ask for a natural conversational pace.`,
        `Follow the person's workflow wherever it speaks to this.`,
      ]
        .filter((line) => line !== null)
        .join("\n");
      break;
    }

    case "packaging":
      system = `You write publishing metadata for short-form video. Titles are clickable without being misleading. ${OUTPUT_RULES}`;
      prompt = `${brief}

Angle: ${context.angle?.text ?? "(none)"}
Script summary: ${(context.scenes ?? []).slice(0, 3).map((s) => s.narration).join(" ")}

Produce:
- titleOptions: 3–6 titles, each under 60 characters, no emoji.
- thumbnailConcept: one paragraph describing the frame, subject expression and text overlay.
- caption: the post caption, first line is the strongest sentence.
- hashtags: 4–8, lowercase, no spaces.`;
      break;
  }

  // A workflow the person uploaded goes first. The task's own system text, which ends with
  // the output rules, stays last so the reply is still the JSON the app checks.
  if (context.workflow) system = `${workflowPreamble(context.workflow)}

${system}`;

  return {
    task,
    system,
    prompt,
    schemaName: `cg_${task}`,
    jsonSchema: jsonSchemaFor(task),
    context,
  };
}
