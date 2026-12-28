import ffmpeg from "fluent-ffmpeg";

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  resolution: string;
  codec: string;
  bitrate: number;
  fps: number;
}

// Browser (MediaRecorder) WebM files carry no duration: ffprobe reports
// "N/A", which became NaN and crashed every thumbnail. First positive finite
// value wins; 0 means unknown.
export function firstKnownDuration(...values: unknown[]): number {
  for (const value of values) {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }
  return 0;
}

// Total length of an HLS media playlist: the sum of its #EXTINF entries
export function playlistDurationSeconds(playlist: string): number {
  let total = 0;
  for (const match of playlist.matchAll(/^#EXTINF:([\d.]+)/gm)) {
    total += Number(match[1]);
  }
  return Number.isFinite(total) ? total : 0;
}

export function getVideoMetadata(inputPath: string): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) {
        reject(new Error(`Failed to probe video: ${err.message}`));
        return;
      }

      const videoStream = metadata.streams.find(
        (s) => s.codec_type === "video"
      );

      if (!videoStream) {
        reject(new Error("No video stream found"));
        return;
      }

      const duration = firstKnownDuration(
        metadata.format.duration,
        videoStream.duration
      );
      const width = videoStream.width ?? 0;
      const height = videoStream.height ?? 0;
      const fpsStr = videoStream.r_frame_rate ?? "30/1";
      const [fpsNum, fpsDen] = fpsStr.split("/").map(Number);
      const fps =
        fpsDen && fpsDen > 0 && fpsNum !== undefined ? fpsNum / fpsDen : 30;

      resolve({
        duration: Math.round(duration),
        width,
        height,
        resolution: `${width}x${height}`,
        codec: videoStream.codec_name ?? "unknown",
        bitrate: Number(metadata.format.bit_rate ?? 0),
        fps: Math.round(fps),
      });
    });
  });
}

export function transcodeVideo(
  inputPath: string,
  outputPath: string,
  options: {
    width?: number;
    height?: number;
    videoBitrate?: string;
    audioBitrate?: string;
    preset?: string;
  } = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    let command = ffmpeg(inputPath).output(outputPath).videoCodec("libx264").audioCodec("aac");

    if (options.width && options.height) {
      command = command.size(`${options.width}x${options.height}`);
    }

    if (options.videoBitrate) {
      command = command.videoBitrate(options.videoBitrate);
    }

    if (options.audioBitrate) {
      command = command.audioBitrate(options.audioBitrate);
    }

    command = command.outputOptions([
      "-preset",
      options.preset ?? "medium",
      "-movflags",
      "+faststart",
      "-pix_fmt",
      "yuv420p",
    ]);

    command
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Transcode failed: ${err.message}`))
      )
      .run();
  });
}

export function generateThumbnailAt(
  inputPath: string,
  outputPath: string,
  timestampSeconds: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .screenshots({
        timestamps: [timestampSeconds],
        filename: outputPath.split("/").pop() ?? "thumbnail.jpg",
        folder: outputPath.substring(0, outputPath.lastIndexOf("/")),
        size: "1280x720",
      })
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Thumbnail generation failed: ${err.message}`))
      );
  });
}

export function extractAudioTrack(
  inputPath: string,
  outputPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioCodec("libmp3lame")
      .audioBitrate("128k")
      .audioFrequency(16000)
      .audioChannels(1)
      .output(outputPath)
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Audio extraction failed: ${err.message}`))
      )
      .run();
  });
}

export function createHLSStream(
  inputPath: string,
  outputDir: string,
  resolution: { width: number; height: number; bitrate: string; name: string }
): Promise<string> {
  const outputPath = `${outputDir}/${resolution.name}.m3u8`;

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoCodec("libx264")
      .audioCodec("aac")
      .size(`${resolution.width}x${resolution.height}`)
      .videoBitrate(resolution.bitrate)
      .audioBitrate("128k")
      .outputOptions([
        "-preset",
        "veryfast",
        "-g",
        "48",
        "-keyint_min",
        "48",
        "-sc_threshold",
        "0",
        "-hls_time",
        "4",
        "-hls_playlist_type",
        "vod",
        "-hls_segment_filename",
        `${outputDir}/${resolution.name}_%03d.ts`,
        "-pix_fmt",
        "yuv420p",
      ])
      .output(outputPath)
      .on("end", () => resolve(outputPath))
      .on("error", (err) =>
        reject(new Error(`HLS encoding failed for ${resolution.name}: ${err.message}`))
      )
      .run();
  });
}

export interface SpriteSheetMeta {
  intervalSeconds: number;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  frameCount: number;
}

const SPRITE_TILE_WIDTH = 320;
const SPRITE_TILE_HEIGHT = 180;
const SPRITE_COLUMNS = 5;
const SPRITE_MAX_FRAMES = 100;

export function generateSpriteSheet(
  inputPath: string,
  outputPath: string,
  durationSeconds: number
): Promise<SpriteSheetMeta> {
  const intervalSeconds = Math.max(
    1,
    Math.ceil(durationSeconds / SPRITE_MAX_FRAMES)
  );
  const frameCount = Math.max(1, Math.floor(durationSeconds / intervalSeconds));
  const rows = Math.ceil(frameCount / SPRITE_COLUMNS);

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoFilters(
        `fps=1/${intervalSeconds},scale=${SPRITE_TILE_WIDTH}:${SPRITE_TILE_HEIGHT},tile=${SPRITE_COLUMNS}x${rows}`
      )
      .outputOptions(["-frames:v", "1", "-q:v", "3"])
      .output(outputPath)
      .on("end", () =>
        resolve({
          intervalSeconds,
          tileWidth: SPRITE_TILE_WIDTH,
          tileHeight: SPRITE_TILE_HEIGHT,
          columns: SPRITE_COLUMNS,
          frameCount,
        })
      )
      .on("error", (err) =>
        reject(new Error(`Sprite sheet generation failed: ${err.message}`))
      )
      .run();
  });
}

export function transcodeToStreamableMp4(
  inputPath: string,
  outputPath: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoCodec("libx264")
      .audioCodec("aac")
      .audioBitrate("128k")
      // Cap at 720p and bound the bitrate — the video is streamed by proxying
      // Google Drive, which is latency-bound, so a smaller/steadier file plays
      // far more smoothly than a large 1080p one
      .videoFilters("scale='min(1280,iw)':-2")
      .outputOptions([
        "-preset",
        "veryfast",
        "-crf",
        "26",
        "-maxrate",
        "2500k",
        "-bufsize",
        "5000k",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
      ])
      .output(outputPath)
      .on("end", () => resolve(outputPath))
      .on("error", (err) =>
        reject(new Error(`MP4 transcode failed: ${err.message}`))
      )
      .run();
  });
}

export function createMasterPlaylist(
  streams: Array<{
    name: string;
    width: number;
    height: number;
    bandwidth: number;
  }>
): string {
  let playlist = "#EXTM3U\n#EXT-X-VERSION:3\n";

  for (const stream of streams) {
    playlist += `#EXT-X-STREAM-INF:BANDWIDTH=${stream.bandwidth},RESOLUTION=${stream.width}x${stream.height}\n`;
    playlist += `${stream.name}.m3u8\n`;
  }

  return playlist;
}
