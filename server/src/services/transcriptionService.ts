import { createReadStream } from "node:fs";
import { getOpenAI, WHISPER_MODEL } from "../config/ai.js";
import type { TranscriptionSegment } from "../types/index.js";

interface TranscriptionResult {
  fullText: string;
  segments: TranscriptionSegment[];
  language: string;
  duration: number;
}

export async function transcribe(
  audioPath: string
): Promise<TranscriptionResult> {
  // Resolve the client first so an unconfigured key doesn't leak an open stream
  const openai = getOpenAI();
  const audioStream = createReadStream(audioPath);

  const verboseResponse = await openai.audio.transcriptions.create({
    file: audioStream,
    model: WHISPER_MODEL,
    response_format: "verbose_json",
    timestamp_granularities: ["segment"],
    // No fixed language: Whisper detects it, so Korean (or any) speech is
    // transcribed as spoken instead of being forced into English
  });

  const responseData = verboseResponse as unknown as {
    text: string;
    language: string;
    duration: number;
    segments?: Array<{
      start: number;
      end: number;
      text: string;
    }>;
  };

  const fullText = responseData.text ?? "";
  const language = responseData.language ?? "en";
  const duration = responseData.duration ?? 0;

  const segments: TranscriptionSegment[] = (
    responseData.segments ?? []
  ).map((seg) => ({
    start: Math.round(seg.start * 100) / 100,
    end: Math.round(seg.end * 100) / 100,
    text: seg.text.trim(),
  }));

  if (segments.length === 0 && fullText.length > 0) {
    segments.push({
      start: 0,
      end: duration,
      text: fullText,
    });
  }

  return {
    fullText,
    segments,
    language,
    duration,
  };
}

export function formatTranscriptForSummary(
  segments: TranscriptionSegment[]
): string {
  return segments
    .map((seg) => {
      const startMin = Math.floor(seg.start / 60);
      const startSec = Math.round(seg.start % 60);
      const timestamp = `${startMin}:${startSec.toString().padStart(2, "0")}`;
      return `[${timestamp}] ${seg.text}`;
    })
    .join("\n");
}
