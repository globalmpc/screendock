import { getAnthropic, CLAUDE_MODEL, CLAUDE_MAX_TOKENS } from "../config/ai.js";
import type { TranscriptionSegment, ChapterMarker } from "../types/index.js";
import { formatTranscriptForSummary } from "./transcriptionService.js";

interface SummaryResult {
  summary: string;
  chapters: ChapterMarker[];
  keyPoints: string[];
}

export async function generateSummary(
  transcript: string,
  segments: TranscriptionSegment[]
): Promise<SummaryResult> {
  const formattedTranscript = formatTranscriptForSummary(segments);
  const totalDuration = segments.length > 0
    ? Math.max(...segments.map((s) => s.end))
    : 0;

  const prompt = `You are analyzing a video recording transcript. Provide a structured analysis in JSON format.

The video is ${Math.round(totalDuration / 60)} minutes long.

Transcript:
${formattedTranscript}

Full text (for context):
${transcript}

Respond with ONLY valid JSON in exactly this format, no other text:
{
  "summary": "A concise 2-3 sentence summary of the video content. Focus on what was discussed or demonstrated.",
  "chapters": [
    {"time": 0, "title": "Introduction"},
    {"time": 60, "title": "Chapter title based on content shift"}
  ],
  "keyPoints": [
    "First key takeaway or important point",
    "Second key takeaway or important point",
    "Third key takeaway or important point"
  ]
}

Rules:
- Summary should be 2-3 sentences, capturing the main topic and purpose.
- Chapters should mark significant topic changes. Use the timestamp (in seconds) from the transcript. Include 3-8 chapters depending on video length.
- Key points should be 3-7 actionable or notable takeaways.
- Write the summary, chapter titles, and key points in the same language as the transcript (e.g. a Korean transcript gets Korean notes).
- All chapter times must be valid numbers in seconds within the video duration.
- Do not include markdown formatting, just raw JSON.`;

  const response = await getAnthropic().messages.create({
    model: CLAUDE_MODEL,
    max_tokens: CLAUDE_MAX_TOKENS,
    messages: [
      {
        role: "user",
        content: prompt,
      },
    ],
  });

  const textContent = response.content.find((block) => block.type === "text");

  if (!textContent || textContent.type !== "text") {
    throw new Error("No text response from Claude API");
  }

  const rawText = textContent.text.trim();

  let parsed: { summary: string; chapters: ChapterMarker[]; keyPoints: string[] };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("Failed to parse Claude response as JSON");
    }
    parsed = JSON.parse(jsonMatch[0]);
  }

  const summary = typeof parsed.summary === "string" ? parsed.summary : "";

  const chapters: ChapterMarker[] = Array.isArray(parsed.chapters)
    ? parsed.chapters
        .filter(
          (ch): ch is ChapterMarker =>
            typeof ch === "object" &&
            ch !== null &&
            typeof ch.time === "number" &&
            typeof ch.title === "string"
        )
        .map((ch) => ({
          time: Math.max(0, Math.round(ch.time)),
          title: ch.title.trim(),
        }))
        .sort((a, b) => a.time - b.time)
    : [];

  const keyPoints: string[] = Array.isArray(parsed.keyPoints)
    ? parsed.keyPoints.filter(
        (point): point is string => typeof point === "string"
      )
    : [];

  return {
    summary,
    chapters,
    keyPoints,
  };
}
