import { countWords } from "./formats";
import type { Language } from "./enums";

/**
 * Generated clips: short talking videos made from reference pictures, a voice line and a
 * prompt (the `clips` pipeline). Pure rules, tested, shared by the server and the editor.
 */

/** Seedance accepts 4 to 15 seconds per clip. */
export const CLIP_MIN_SECONDS = 4;
export const CLIP_MAX_SECONDS = 15;

/**
 * Words a voice speaks per second. Measured on the spike: an Indonesian voice at about 3.2
 * (16 words in 5.0 s), an English voice at about 2.5 (19 words in 7.4 s). Used to size a
 * clip before the real voice exists; once it does, its real length is used instead.
 */
export const SPEECH_WORDS_PER_SECOND: Readonly<Record<Language, number>> = { id: 3.0, en: 2.5 };

/** A clip is the voice plus about a second of lead-in and tail, whole seconds, within limits. */
export function clipSecondsForVoice(voiceSeconds: number, maxSeconds: number = CLIP_MAX_SECONDS): number {
  const wanted = Math.ceil(Math.max(0, voiceSeconds) + 1);
  return Math.min(Math.max(CLIP_MIN_SECONDS, wanted), Math.max(CLIP_MIN_SECONDS, maxSeconds));
}

export function clipSecondsForDialogue(
  dialogue: string,
  language: Language,
  maxSeconds: number = CLIP_MAX_SECONDS,
): number {
  return clipSecondsForVoice(countWords(dialogue) / SPEECH_WORDS_PER_SECOND[language], maxSeconds);
}

export type SpeechFit = "short" | "good" | "long";

/**
 * Does the voice line fit the clip? Seedance spreads speech over the whole clip, so a line
 * far shorter than the clip is stretched with long silences inside sentences (the stop-start
 * delivery that sounded robotic), and a line as long as the clip risks being cut off.
 * The limits come from three test clips: a line filling 76% of its clip was stretched, one
 * filling 89% was natural. Treat this as a guide, not a guarantee.
 */
export function speechFit(
  voiceSeconds: number,
  clipSeconds: number,
): { fit: SpeechFit; ratio: number; message: string } {
  const ratio = clipSeconds > 0 ? voiceSeconds / clipSeconds : 0;
  if (ratio < 0.75) {
    return {
      fit: "short",
      ratio,
      message:
        "The line is short for this clip, so the speech may be stretched with long pauses. Shorten the clip or lengthen the line.",
    };
  }
  if (ratio > 0.97) {
    return {
      fit: "long",
      ratio,
      message: "The line fills the whole clip and may be cut off. Make the clip a second or two longer.",
    };
  }
  return { fit: "good", ratio, message: "The line fits the clip." };
}

/** Lowercase words with punctuation removed, for comparing dialogue regardless of formatting. */
export function dialogueWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter((word) => word.length > 0);
}

/**
 * True when the planned clips say exactly the dialogue the person wrote, in order, word for
 * word (case and punctuation aside). The writer may split it across clips, never change it.
 */
export function dialogueKept(original: string, clips: ReadonlyArray<{ dialogue: string }>): boolean {
  const a = dialogueWords(original);
  const b = dialogueWords(clips.map((clip) => clip.dialogue).join(" "));
  return a.length === b.length && a.every((word, index) => word === b[index]);
}

/** What each reference picture is for. The clip prompt must say so for every one. */
export const REFERENCE_ROLES = ["character", "clothing", "prop", "location"] as const;
export type ReferenceRole = (typeof REFERENCE_ROLES)[number];

export const REFERENCE_ROLE_LABELS: Readonly<Record<ReferenceRole, string>> = {
  character: "MAIN CHARACTER",
  clothing: "CLOTHING",
  prop: "PROP",
  location: "LOCATION",
};

/** Seedance takes up to 9 reference images in one request. */
export const MAX_REFERENCES = 9;

/**
 * The reference legend put in front of every clip prompt, so no reference is ever ambiguous:
 * "IMAGE 1 = MAIN CHARACTER REFERENCE", then the voice reference when there is one.
 */
export function referenceLegend(roles: ReadonlyArray<ReferenceRole>, hasVoice: boolean): string {
  const lines = roles.map((role, index) => `IMAGE ${index + 1} = ${REFERENCE_ROLE_LABELS[role]} REFERENCE. Refer to it as @Image${index + 1}.`);
  if (hasVoice) lines.push("AUDIO 1 = VOICE REFERENCE. Refer to it as @Audio1: keep the voice identity, accent, pitch and delivery style.");
  return lines.join("\n");
}
