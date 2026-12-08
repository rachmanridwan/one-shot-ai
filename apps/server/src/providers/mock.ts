import {
  FORMAT_SPECS,
  WORDS_PER_SECOND,
  assignBeats,
  criteriaFor,
  durationTolerance,
  type AngleSetDraft,
  type ClipPlanDraft,
  type HookSetDraft,
  type PackagingDraft,
  type Project,
  type ReviewDraft,
  type ScriptDraft,
} from "@cg/shared";
import { createLogger } from "../logger";
import type { LlmCall, LlmProvider, PipelineContext } from "./types";

const log = createLogger("llm:mock");

/**
 * Deterministic stand-in for a language model.
 *
 * This is deliberately *not* random filler. It reads the project's duration,
 * language, selected angle and hook, and produces structurally correct output
 * that the persisted pipeline can be exercised against: scene counts inside the
 * format's range, narration lengths that land on the target word budget, and a
 * review whose scores are computed from the actual script rather than invented.
 *
 * That makes it useful twice: for development without API keys, and as a
 * reference for what a real provider must return.
 */

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function words(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const isIndonesian = (project: Project) => project.language === "id";

/**
 * Strips a leading question word so the topic can be embedded in a sentence.
 * Without this, "Kenapa kopi..." produces "alasan kenapa Kenapa kopi...".
 */
function core(topic: string): string {
  return topic.replace(/^(kenapa|mengapa|why|how|bagaimana)\s+/i, "").trim();
}

// --- Angles ---------------------------------------------------------------

function buildAngles(ctx: PipelineContext): AngleSetDraft {
  const { project } = ctx;
  const topic = core(project.topic.trim());
  const spec = FORMAT_SPECS[project.durationFormat];
  const id = isIndonesian(project);

  const shapes = id
    ? [
        { text: `Kebanyakan orang salah paham soal ${topic}`, why: "Membalik asumsi umum di 3 detik pertama, cocok untuk short-form." },
        { text: `${spec.scenes[0]} hal tentang ${topic} yang jarang dibahas`, why: "Struktur daftar memberi pacing alami dan mudah dipotong per scene." },
        { text: `Kisah nyata di balik ${topic}`, why: "Naratif personal menahan retensi lebih lama, bagus untuk durasi menengah." },
        { text: `Mitos soal ${topic} yang perlu dihentikan`, why: "Konflik jelas, memicu komentar dan share." },
        { text: `Cara praktis memulai ${topic} tanpa modal besar`, why: "Janji hasil konkret, konversi tinggi untuk format promosi." },
      ]
    : [
        { text: `Most people get ${topic} wrong`, why: "Reverses a common assumption in the first three seconds." },
        { text: `${spec.scenes[0]} things about ${topic} nobody explains`, why: "A list structure gives natural pacing and clean scene breaks." },
        { text: `The real story behind ${topic}`, why: "A personal narrative holds retention on mid-length videos." },
        { text: `The ${topic} myths worth killing`, why: "Clear conflict drives comments and shares." },
        { text: `How to start with ${topic} on a small budget`, why: "Concrete payoff; strong for promotional goals." },
      ];

  // Rotate by topic so different projects do not all start with the same angle.
  const offset = hash(topic) % shapes.length;
  const rotated = [...shapes.slice(offset), ...shapes.slice(0, offset)];

  return {
    angles: rotated.slice(0, 5).map((shape) => ({
      text: shape.text,
      rationale: shape.why,
    })),
  };
}

// --- Hooks ----------------------------------------------------------------

function buildHooks(ctx: PipelineContext): HookSetDraft {
  const { project, angle } = ctx;
  const topic = core(project.topic.trim());
  const id = isIndonesian(project);
  const subject = angle?.text ?? topic;

  const hooks = id
    ? [
        {
          spokenLine: `Kalau kamu masih percaya itu, tiga puluh detik ini akan mengubahnya.`,
          visualIdea: `Close-up tangan mematikan alarm, lalu pot kopi yang belum tersentuh.`,
          onScreenText: "STOP DULU",
        },
        {
          spokenLine: `Ini alasan sebenarnya kenapa ${topic} terasa tidak masuk akal.`,
          visualIdea: "Teks besar memenuhi layar, satu kata ditebalkan tiap ketukan.",
          onScreenText: "ALASANNYA",
        },
        {
          spokenLine: `Aku dulu melakukan ini setiap hari sampai tahu faktanya.`,
          visualIdea: "Foto lama, lalu potongan video pendek aktivitas pagi.",
          onScreenText: "AKU DULU SALAH",
        },
        {
          spokenLine: `Dua menit lagi kamu akan lihat ${subject} dengan cara berbeda.`,
          visualIdea: "Grafik sederhana yang berubah bentuk mengikuti narasi.",
          onScreenText: "2 MENIT",
        },
      ]
    : [
        {
          spokenLine: `If you still believe that, the next thirty seconds will change it.`,
          visualIdea: "Close-up of a hand killing an alarm, then an untouched cup.",
          onScreenText: "HOLD ON",
        },
        {
          spokenLine: `Here is the real reason ${topic} makes no sense.`,
          visualIdea: "Full-frame type, one word emphasised per beat.",
          onScreenText: "THE REASON",
        },
        {
          spokenLine: `I did this every day until I learned how it actually works.`,
          visualIdea: "An old photo, then short cuts of a morning routine.",
          onScreenText: "I WAS WRONG",
        },
        {
          spokenLine: `Two minutes from now you will see ${subject} differently.`,
          visualIdea: "A simple chart reshaping itself as the narration moves.",
          onScreenText: "2 MINUTES",
        },
      ];

  return { hooks };
}

// --- Script ---------------------------------------------------------------

function buildScript(ctx: PipelineContext): ScriptDraft {
  const { project, hook } = ctx;
  const topic = core(project.topic.trim());
  const spec = FORMAT_SPECS[project.durationFormat];
  const id = isIndonesian(project);

  // Keep the subject short: pasting a whole topic sentence into every scene makes
  // the word budget impossible to hit for 15s and 30s formats.
  const subject = topic.split(/\s+/).slice(0, 5).join(" ");

  const sceneCount = Math.round((spec.scenes[0] + spec.scenes[1]) / 2);
  const totalWords = Math.round(
    (spec.narrationWords[0] + spec.narrationWords[1]) / 2,
  );
  const budget = Math.max(6, totalWords / sceneCount);

  /**
   * Greedily assembles narration from short pieces until it is within ~15% of
   * the per-scene budget. Pieces that would overflow are skipped rather than
   * truncated, so every scene ends on a sentence boundary.
   */
  function compose(pieces: string[]): string {
    let out = "";
    for (const piece of pieces) {
      const candidate = out ? `${out} ${piece}` : piece;
      if (words(candidate) > budget * 1.15 && out) continue;
      if (!out && words(piece) > budget * 1.4) continue;
      out = candidate;
      if (words(out) >= budget * 0.85) break;
    }
    return out;
  }

  const details = id
    ? [
        "Efeknya baru terasa setelah beberapa hari.",
        "Pola ini muncul di hampir setiap kasus.",
        "Bedanya jelas di minggu pertama.",
        `Inti dari ${subject} justru ada di detail kecil.`,
        "Kebanyakan orang melewatkan bagian ini.",
        "Urutannya lebih penting daripada dosisnya.",
      ]
    : [
        "The effect only shows after a few days.",
        "The pattern turns up in almost every case.",
        "The difference is obvious in week one.",
        `The core of ${subject} is a small detail.`,
        "Most people skip this part entirely.",
        "Sequence matters more than quantity.",
      ];

  const scenes: ScriptDraft["scenes"] = [];

  for (let i = 0; i < sceneCount; i += 1) {
    const isFirst = i === 0;
    const isLast = i === sceneCount - 1;
    const point = i;

    let narration: string;
    let onScreenText: string | null = null;
    let visualDesc: string;

    if (isFirst) {
      narration = id
        ? (hook?.spokenLine ?? `Kebanyakan orang salah paham soal ${subject}.`)
        : (hook?.spokenLine ?? `Most people get ${subject} wrong.`);
      onScreenText = hook?.onScreenText ?? (id ? "MULAI DARI SINI" : "START HERE");
      visualDesc = id
        ? `Shot pembuka yang menahan perhatian: ${subject}, kontras warna tinggi, satu subjek di tengah frame.`
        : `An attention-holding opening on ${subject}: high contrast, one subject centred.`;
    } else if (isLast) {
      narration = compose(
        id
          ? ["Simpan dulu kalau ini berguna.", "Besok aku bahas bagian yang sering dilewatkan.", "Komentar kalau kamu mau lanjutannya."]
          : ["Save this if it helped.", "Tomorrow I cover the part people skip.", "Comment if you want the follow-up."],
      );
      onScreenText = id ? "SIMPAN DULU" : "SAVE THIS";
      visualDesc = id
        ? "Frame penutup bersih dengan ruang untuk teks ajakan, tanpa visual ramai."
        : "Clean end frame with room for a call to action, no busy visuals.";
    } else {
      narration = compose(
        id
          ? [`Poin ${point} sebenarnya sederhana.`, `${subject} bekerja lewat satu mekanisme.`, ...details]
          : [`Point ${point} is simpler than it looks.`, `${subject} works through one mechanism.`, ...details],
      );
      visualDesc = id
        ? `Visual pendukung poin ${point}: detail ${subject} dari sudut dekat, gerakan kamera lambat.`
        : `Supporting visual for point ${point}: a close, slow move on ${subject}.`;
    }

    scenes.push({
      narration,
      visualDesc,
      onScreenText,
      visualType: "ai_image",
      beat: null,
      estSeconds: Math.round((words(narration) / WORDS_PER_SECOND) * 10) / 10,
    });
  }

  // A content type's parts: place each scene in one, by position, as a real writer's
  // labels would be checked and placed.
  const beats = ctx.styles.contentType?.payload.beats;
  if (beats) {
    const names = assignBeats(scenes.length, beats);
    scenes.forEach((scene, index) => {
      scene.beat = names[index] ?? null;
    });
  }

  return { scenes };
}

// --- Review ---------------------------------------------------------------

function buildReview(ctx: PipelineContext): ReviewDraft {
  const { project, scenes = [], hook } = ctx;
  const spec = FORMAT_SPECS[project.durationFormat];
  const total = scenes.reduce((sum, scene) => sum + (scene.estSeconds || 0), 0);
  const window = durationTolerance(spec.seconds, 0.1);
  const onTarget = total >= window.min && total <= window.max;

  // Scores derive from measurable properties of the script, so the review
  // changes when the script changes instead of being decorative.
  const pacing = onTarget ? 8 : total < window.min ? 5 : 4;
  const hookScore = hook ? 8 : 5;
  const avgWords =
    scenes.length > 0
      ? scenes.reduce((sum, s) => sum + words(s.narration), 0) / scenes.length
      : 0;
  const clarity = avgWords > 34 ? 6 : 8;
  const cta = scenes.some((s) => /simpan|save|follow|ikuti/i.test(s.narration)) ? 8 : 6;
  const loopability = spec.usesChapters ? null : 7;

  // Score exactly the criteria this content type asks for. A criterion the mock has no
  // measurement for (a custom one such as "atmosphere") blends pacing and clarity, so
  // it still moves when the script does.
  const criteria = criteriaFor(ctx.styles.contentType?.payload ?? null, { usesChapters: spec.usesChapters });
  const known: Record<string, number | null> = { hook: hookScore, pacing, clarity, cta, loopability };
  const scores: Record<string, number | null> = {};
  for (const key of criteria) {
    scores[key] = key in known ? (known[key] ?? null) : Math.round((pacing + clarity) / 2);
  }

  // Average every criterion that applies, so the overall agrees with the bars shown.
  const applicable = Object.values(scores).filter((score): score is number => score !== null);
  const overall =
    Math.round((applicable.reduce((sum, score) => sum + score, 0) / applicable.length) * 10) / 10;

  const suggestions: ReviewDraft["suggestions"] = [];
  if (!onTarget && criteria.includes("pacing")) {
    suggestions.push({
      criterion: "pacing",
      issue: `Estimated ${total.toFixed(1)}s against a ${spec.seconds}s target.`,
      fix:
        total < window.min
          ? "Add one more scene with a concrete example before the CTA."
          : "Cut the weakest middle scene; the CTA currently arrives too late.",
      sceneOrder: null,
    });
  }
  if (criteria.includes("hook") && scenes[0] && words(scenes[0].narration) > 16) {
    suggestions.push({
      criterion: "hook",
      issue: "The first line is longer than a three-second hook allows.",
      fix: "Trim the opening line to a single claim of eight words or fewer.",
      sceneOrder: 0,
    });
  }
  if (criteria.includes("clarity") && clarity < 8) {
    suggestions.push({
      criterion: "clarity",
      issue: "Scenes average more than 34 spoken words, which is dense at this pace.",
      fix: "Split the longest scene into two and give each one visual.",
      sceneOrder: Math.min(2, Math.max(0, scenes.length - 2)),
    });
  }

  return {
    scores,
    overall,
    suggestions: suggestions.slice(0, 4),
    // Deliberately zero: the mock spends nothing, and claiming otherwise would
    // corrupt the usage ledger.
    costEstimateUsd: 0,
  };
}

// --- Packaging ------------------------------------------------------------

function buildPackaging(ctx: PipelineContext): PackagingDraft {
  const { project, angle } = ctx;
  const topic = core(project.topic.trim());
  const id = isIndonesian(project);
  const sceneCount = ctx.scenes?.length ?? 0;

  return {
    titleOptions: id
      ? [
          `${topic} — yang tidak diceritakan siapa pun`,
          `Berhenti lakukan ini soal ${topic}`,
          `${sceneCount} hal soal ${topic} dalam satu menit`,
        ]
      : [
          `${topic} — the part nobody tells you`,
          `Stop doing this with ${topic}`,
          `${sceneCount} things about ${topic} in one minute`,
        ],
    thumbnailConcept: id
      ? `Wajah setengah frame dengan ekspresi ragu, teks besar tiga kata di sisi lain, latar gelap dengan satu aksen oranye.`
      : `Half-frame face with a doubtful expression, three-word headline on the other side, dark background with one orange accent.`,
    caption: id
      ? `${angle?.text ?? topic}. Simpan untuk nanti — bagian yang paling sering dilewatkan ada di akhir.`
      : `${angle?.text ?? topic}. Save it for later — the part people skip is at the end.`,
    hashtags: ["#edukasi", "#tips", "#viral", "#fyp"],
  };
}

/**
 * Splits the dialogue at sentence ends into clips of a few sentences each, and gives each a
 * plain prompt. The words are copied untouched, which is exactly what a real writer must do.
 */
function buildClipPlan(ctx: PipelineContext): ClipPlanDraft {
  const maxWords = Math.max(6, Math.floor(((ctx.clips?.maxSeconds ?? 15) - 1) * 2.5));
  const sentences = ctx.project.dialogue.match(/[^.!?]+[.!?]*\s*/g)?.map((part) => part.trim()).filter(Boolean) ?? [];
  const groups: string[][] = [];
  for (const sentence of sentences) {
    const last = groups[groups.length - 1];
    if (last && words(last.join(" ")) + words(sentence) <= maxWords) last.push(sentence);
    else groups.push([sentence]);
  }
  return {
    clips: groups.map((group, index) => ({
      dialogue: group.join(" "),
      clipPrompt: `Clip ${index + 1} of ${groups.length}. Medium shot of the character from @Image1 in the same location as before, relaxed and confident, speaking in a natural conversational pace in the voice of @Audio1. A real in-game style camera, no cuts inside the sentence.`,
    })),
  };
}

export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";
  readonly model = "mock-deterministic-v1";

  async generate<T>(call: LlmCall, parse: (raw: unknown) => T) {
    const startedAt = Date.now();
    const context = call.context;
    const id = isIndonesian(context.project);

    // A little latency so the UI's progress states are actually exercised.
    await new Promise((resolve) => setTimeout(resolve, 220));

    let draft: unknown;
    switch (call.task) {
      case "angles":
        draft = buildAngles(context);
        break;
      case "hooks":
        draft = buildHooks(context);
        break;
      case "script":
        draft = buildScript(context);
        break;
      case "review":
        draft = buildReview(context);
        break;
      case "packaging":
        draft = buildPackaging(context);
        break;
      case "clip_plan":
        draft = buildClipPlan(context);
        break;
    }

    const data = parse(draft);
    const chars = call.prompt.length + JSON.stringify(draft ?? {}).length;

    log.debug(`${call.task} produced in ${Date.now() - startedAt}ms (${id ? "id" : "en"})`);

    return {
      data,
      usage: {
        provider: this.name,
        model: this.model,
        units: Math.ceil(chars / 4),
        unitType: "tokens" as const,
        costUsd: 0,
      },
    };
  }
}
