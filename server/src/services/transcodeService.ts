import { writeFileSync } from "node:fs";
import {
  getVideoMetadata,
  createHLSStream,
  createMasterPlaylist,
  generateThumbnailAt,
  extractAudioTrack,
  transcodeToStreamableMp4,
  type VideoMetadata,
} from "../utils/ffmpeg.js";

interface HLSResolution {
  name: string;
  width: number;
  height: number;
  bitrate: string;
  bandwidth: number;
}

const HLS_RESOLUTIONS: HLSResolution[] = [
  {
    name: "1080p",
    width: 1920,
    height: 1080,
    bitrate: "5000k",
    bandwidth: 5000000,
  },
  {
    name: "720p",
    width: 1280,
    height: 720,
    bitrate: "2800k",
    bandwidth: 2800000,
  },
  {
    name: "480p",
    width: 854,
    height: 480,
    bitrate: "1400k",
    bandwidth: 1400000,
  },
];

function getApplicableResolutions(
  sourceHeight: number
): HLSResolution[] {
  return HLS_RESOLUTIONS.filter(
    (resolution) => resolution.height <= sourceHeight
  );
}

export async function transcodeToHLS(
  inputPath: string,
  outputDir: string
): Promise<{
  masterPlaylistPath: string;
  segmentFiles: string[];
  resolutions: string[];
}> {
  const metadata = await getVideoMetadata(inputPath);
  const applicableResolutions = getApplicableResolutions(metadata.height);

  if (applicableResolutions.length === 0) {
    const lowestRes = HLS_RESOLUTIONS[HLS_RESOLUTIONS.length - 1];
    if (lowestRes) {
      applicableResolutions.push(lowestRes);
    }
  }

  const segmentFiles: string[] = [];
  const completedResolutions: string[] = [];

  for (const resolution of applicableResolutions) {
    const playlistPath = await createHLSStream(inputPath, outputDir, resolution);
    segmentFiles.push(playlistPath);
    completedResolutions.push(resolution.name);
  }

  const masterPlaylistContent = createMasterPlaylist(
    applicableResolutions.map((r) => ({
      name: r.name,
      width: r.width,
      height: r.height,
      bandwidth: r.bandwidth,
    }))
  );

  const masterPlaylistPath = `${outputDir}/master.m3u8`;
  writeFileSync(masterPlaylistPath, masterPlaylistContent, "utf-8");

  return {
    masterPlaylistPath,
    segmentFiles,
    resolutions: completedResolutions,
  };
}

export async function generateThumbnail(
  inputPath: string,
  outputPath: string,
  timestampOverride?: number
): Promise<string> {
  const metadata = await getVideoMetadata(inputPath);
  const timestamp =
    timestampOverride !== undefined
      ? timestampOverride
      : Math.round(metadata.duration * 0.25);

  const clampedTimestamp = Math.min(
    Math.max(timestamp, 0),
    Math.max(metadata.duration - 1, 0)
  );

  await generateThumbnailAt(inputPath, outputPath, clampedTimestamp);
  return outputPath;
}

export async function extractAudio(
  inputPath: string,
  outputPath: string
): Promise<string> {
  await extractAudioTrack(inputPath, outputPath);
  return outputPath;
}

export async function getMetadata(inputPath: string): Promise<VideoMetadata> {
  return getVideoMetadata(inputPath);
}

export async function transcodeToMp4(
  inputPath: string,
  outputPath: string
): Promise<string> {
  return transcodeToStreamableMp4(inputPath, outputPath);
}
