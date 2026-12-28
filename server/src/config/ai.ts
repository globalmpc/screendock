import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "./env.js";

let openaiClient: OpenAI | undefined;
let anthropicClient: Anthropic | undefined;

// Both AI steps are optional: without a key the step is skipped and the video
// is still marked READY (see the transcode and transcription workers)
export const transcriptionEnabled = Boolean(env.OPENAI_API_KEY);
export const summaryEnabled = Boolean(env.ANTHROPIC_API_KEY);

// Lazy so environments without AI keys can boot
export function getOpenAI(): OpenAI {
  if (!env.OPENAI_API_KEY) {
    throw new Error("OpenAI is not configured in this environment");
  }
  return (openaiClient ??= new OpenAI({ apiKey: env.OPENAI_API_KEY }));
}

export function getAnthropic(): Anthropic {
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error("Anthropic is not configured in this environment");
  }
  return (anthropicClient ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));
}

export const WHISPER_MODEL = "whisper-1" as const;
export const CLAUDE_MODEL = "claude-sonnet-4-20250514" as const;
export const CLAUDE_MAX_TOKENS = 4096 as const;
