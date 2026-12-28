import { generateThumbnailAt, getVideoMetadata } from "../utils/ffmpeg.js";

export async function generateThumbnailFromVideo(
  videoPath: string,
  outputPath: string,
  options: {
    timestamp?: number;
    percentPosition?: number;
  } = {}
): Promise<string> {
  const metadata = await getVideoMetadata(videoPath);
  let timestamp: number;

  if (options.timestamp !== undefined) {
    timestamp = options.timestamp;
  } else if (options.percentPosition !== undefined) {
    const percent = Math.max(0, Math.min(100, options.percentPosition));
    timestamp = Math.round((metadata.duration * percent) / 100);
  } else {
    timestamp = Math.round(metadata.duration * 0.25);
  }

  const clampedTimestamp = Math.min(
    Math.max(timestamp, 0),
    Math.max(metadata.duration - 1, 0)
  );

  await generateThumbnailAt(videoPath, outputPath, clampedTimestamp);
  return outputPath;
}

export async function generateMultipleThumbnails(
  videoPath: string,
  outputDir: string,
  count: number = 4
): Promise<string[]> {
  const metadata = await getVideoMetadata(videoPath);
  const interval = metadata.duration / (count + 1);
  const outputs: string[] = [];

  for (let i = 1; i <= count; i++) {
    const timestamp = Math.round(interval * i);
    const outputPath = `${outputDir}/thumb_${i}.jpg`;
    await generateThumbnailAt(videoPath, outputPath, timestamp);
    outputs.push(outputPath);
  }

  return outputs;
}
