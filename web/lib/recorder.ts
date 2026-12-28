export interface CaptureOptions {
  audio: boolean;
  video: boolean;
  frameRate?: number;
}

export async function requestScreenCapture(
  options: CaptureOptions = { audio: true, video: true },
): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: options.frameRate || 30,
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      cursor: "always",
    } as MediaTrackConstraints,
    audio: options.audio
      ? {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 44100,
        }
      : false,
    preferCurrentTab: false,
    surfaceSwitching: "include",
    selfBrowserSurface: "exclude",
    systemAudio: "include",
  } as DisplayMediaStreamOptions);
  return stream;
}

export async function requestCameraCapture(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30 },
    },
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 44100,
    },
  });
  return stream;
}

// Camera video only — audio is captured separately so the mic toggle is
// honored independently of the camera toggle
export async function requestCameraVideo(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30 },
    },
    audio: false,
  });
  return stream;
}

export async function requestMicCapture(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: 44100,
    },
    video: false,
  });
  return stream;
}

export function combineStreams(
  screenStream: MediaStream,
  cameraStream: MediaStream,
): MediaStream {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Cannot create canvas context");

  const screenTrack = screenStream.getVideoTracks()[0];
  const screenSettings = screenTrack.getSettings();
  canvas.width = screenSettings.width || 1920;
  canvas.height = screenSettings.height || 1080;

  const screenVideo = document.createElement("video");
  screenVideo.srcObject = screenStream;
  screenVideo.muted = true;
  screenVideo.play();

  const camVideo = document.createElement("video");
  camVideo.srcObject = cameraStream;
  camVideo.muted = true;
  camVideo.play();

  const camSize = 200;
  const camPadding = 20;

  function drawFrame() {
    ctx!.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

    // Draw circular camera overlay in bottom-right
    const camX = canvas.width - camSize - camPadding;
    const camY = canvas.height - camSize - camPadding;

    ctx!.save();
    ctx!.beginPath();
    ctx!.arc(camX + camSize / 2, camY + camSize / 2, camSize / 2, 0, Math.PI * 2);
    ctx!.closePath();
    ctx!.clip();
    ctx!.drawImage(camVideo, camX, camY, camSize, camSize);
    ctx!.restore();

    // Draw border for camera circle
    ctx!.beginPath();
    ctx!.arc(camX + camSize / 2, camY + camSize / 2, camSize / 2, 0, Math.PI * 2);
    ctx!.strokeStyle = "#ffffff";
    ctx!.lineWidth = 3;
    ctx!.stroke();

    requestAnimationFrame(drawFrame);
  }

  drawFrame();

  const canvasStream = canvas.captureStream(30);

  // Add audio tracks from both streams
  const audioTracks: MediaStreamTrack[] = [];
  screenStream.getAudioTracks().forEach((track) => audioTracks.push(track));
  cameraStream.getAudioTracks().forEach((track) => audioTracks.push(track));

  if (audioTracks.length > 0) {
    const audioContext = new AudioContext();
    const destination = audioContext.createMediaStreamDestination();

    audioTracks.forEach((track) => {
      const source = audioContext.createMediaStreamSource(new MediaStream([track]));
      source.connect(destination);
    });

    destination.stream.getAudioTracks().forEach((track) => {
      canvasStream.addTrack(track);
    });
  }

  return canvasStream;
}

export function getSupportedMimeType(): string {
  const types = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4",
  ];

  for (const type of types) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }

  return "video/webm";
}

export function createMediaRecorder(
  stream: MediaStream,
  mimeType?: string,
): MediaRecorder {
  const resolvedMimeType = mimeType || getSupportedMimeType();

  const options: MediaRecorderOptions = {
    mimeType: resolvedMimeType,
    videoBitsPerSecond: 2500000,
  };

  try {
    return new MediaRecorder(stream, options);
  } catch {
    // Fallback without specific mime type
    return new MediaRecorder(stream);
  }
}

export async function getAvailableDevices(): Promise<{
  cameras: MediaDeviceInfo[];
  microphones: MediaDeviceInfo[];
}> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    cameras: devices.filter((d) => d.kind === "videoinput"),
    microphones: devices.filter((d) => d.kind === "audioinput"),
  };
}
