/**
 * Minimal WAV support.
 *
 * The mock TTS and music providers must emit real, playable audio so the whole
 * pipeline can be exercised without a vendor. Writing PCM ourselves avoids
 * pulling an encoder into the dependency tree, and reading the header back gives
 * an authoritative duration instead of a guess.
 */

const HEADER_BYTES = 44;

/** 16-bit mono PCM. */
export function encodeWav(
  samples: Float32Array,
  sampleRate: number,
): Buffer {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(HEADER_BYTES + dataBytes);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    // 32767 rather than 32768: symmetric, so a full-scale sine cannot clip.
    buffer.writeInt16LE(Math.round(clamped * 32767), HEADER_BYTES + i * 2);
  }

  return buffer;
}

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationMs: number;
  dataBytes: number;
}

/** Parses RIFF chunks properly: `data` is not always at a fixed offset. */
export function readWavInfo(buffer: Buffer): WavInfo | null {
  if (buffer.length < 12) return null;
  if (buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  if (buffer.toString("ascii", 8, 12) !== "WAVE") return null;

  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataBytes = 0;

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;

    if (id === "fmt ") {
      channels = buffer.readUInt16LE(body + 2);
      sampleRate = buffer.readUInt32LE(body + 4);
      bitsPerSample = buffer.readUInt16LE(body + 14);
    } else if (id === "data") {
      dataBytes = Math.min(size, buffer.length - body);
      break;
    }

    // Chunks are word-aligned.
    offset = body + size + (size % 2);
  }

  if (!sampleRate || !channels || !bitsPerSample) return null;

  const bytesPerFrame = (channels * bitsPerSample) / 8;
  const durationMs = Math.round((dataBytes / bytesPerFrame / sampleRate) * 1000);

  return { sampleRate, channels, bitsPerSample, durationMs, dataBytes };
}

/**
 * Splits a text into words and times them across a known audio duration,
 * proportional to word length.
 *
 * Real TTS APIs return true word timings; `say` does not, so this distributes
 * them. Captions stay aligned to within a syllable, which is enough for review
 * and gets replaced the moment a provider that returns real timings is wired in.
 */
export function distributeWordTimings(
  text: string,
  durationMs: number,
  gapMs = 40,
): Array<{ word: string; startMs: number; endMs: number }> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const weights = words.map((word) => Math.max(1, word.replace(/\W/g, "").length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const speakable = Math.max(1, durationMs - gapMs * (words.length - 1));

  let cursor = 0;
  return words.map((word, index) => {
    const share = (weights[index] ?? 1) / totalWeight;
    const span = Math.max(60, Math.round(speakable * share));
    const startMs = cursor;
    cursor += span + gapMs;
    return { word, startMs, endMs: Math.min(durationMs, startMs + span) };
  });
}

/**
 * Speech-shaped tone sequence: one voiced burst per syllable with an envelope,
 * so the result has real duration, real pauses and real word boundaries.
 * It is obviously not a human voice — this is a stand-in, not a synthesiser.
 */
export function synthesizeSpeechLike(
  text: string,
  options: { sampleRate?: number; msPerSyllable?: number } = {},
): { buffer: Buffer; durationMs: number; words: ReturnType<typeof distributeWordTimings> } {
  const sampleRate = options.sampleRate ?? 22050;
  const msPerSyllable = options.msPerSyllable ?? 165;
  const words = text.trim().split(/\s+/).filter(Boolean);
  const gapMs = 70;

  const syllablesOf = (word: string) =>
    Math.max(1, (word.toLowerCase().match(/[aeiouáéíóú]+/g) ?? []).length);

  const totalMs =
    words.reduce((sum, word) => sum + syllablesOf(word) * msPerSyllable, 0) +
    gapMs * Math.max(0, words.length - 1);

  const samples = new Float32Array(Math.ceil((totalMs / 1000) * sampleRate));
  let cursor = 0;

  for (const [index, word] of words.entries()) {
    const syllables = syllablesOf(word);
    // A different fundamental per word keeps the track from sounding like one beep.
    const fundamental = 130 + ((word.length * 37 + index * 11) % 90);

    for (let syllable = 0; syllable < syllables; syllable += 1) {
      const spanSamples = Math.floor((msPerSyllable / 1000) * sampleRate);
      for (let i = 0; i < spanSamples; i += 1) {
        const t = i / sampleRate;
        const progress = i / spanSamples;
        // Attack/decay so syllables separate cleanly.
        const envelope = Math.sin(Math.PI * progress) ** 1.5;
        const f0 = fundamental + syllable * 8;
        const sample =
          Math.sin(2 * Math.PI * f0 * t) * 0.5 +
          Math.sin(2 * Math.PI * f0 * 2 * t) * 0.22 +
          Math.sin(2 * Math.PI * f0 * 3 * t) * 0.1;

        const at = cursor + i;
        if (at < samples.length) samples[at] = sample * envelope * 0.45;
      }
      cursor += spanSamples;
    }
    cursor += Math.floor((gapMs / 1000) * sampleRate);
  }

  const durationMs = Math.round((samples.length / sampleRate) * 1000);

  return {
    buffer: encodeWav(samples, sampleRate),
    durationMs,
    words: distributeWordTimings(text, durationMs, gapMs),
  };
}

/** A soft chord bed, slowly breathing. Enough to test ducking and mixing. */
export function synthesizeMusicBed(
  seconds: number,
  options: { sampleRate?: number; rootHz?: number } = {},
): Buffer {
  const sampleRate = options.sampleRate ?? 22050;
  const root = options.rootHz ?? 110;
  const total = Math.floor(seconds * sampleRate);
  const samples = new Float32Array(total);

  // Minor-seventh-ish cluster: calm, no strong melody to fight narration.
  const partials = [1, 1.1892, 1.4983, 1.7818];

  for (let i = 0; i < total; i += 1) {
    const t = i / sampleRate;
    const breathe = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / 8);
    let sample = 0;
    for (const [index, partial] of partials.entries()) {
      sample += Math.sin(2 * Math.PI * root * partial * t + index) / (index + 2);
    }
    // Fade the first and last second so a loop does not click.
    const edge = Math.min(1, t / 1, Math.max(0, seconds - t) / 1);
    samples[i] = (sample / partials.length) * breathe * 0.28 * edge;
  }

  return encodeWav(samples, sampleRate);
}
