"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Monitor, Camera, Mic, MicOff, VideoOff } from "lucide-react";
import { getAvailableDevices } from "@/lib/recorder";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface SourceSelectorProps {
  onSelect: (source: "screen", enableCamera: boolean, enableMic: boolean) => void;
  onCancel: () => void;
}

export function SourceSelector({ onSelect, onCancel }: SourceSelectorProps) {
  const [enableCamera, setEnableCamera] = useState(true);
  const [enableMic, setEnableMic] = useState(true);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = useState<string>("");
  const [selectedCam, setSelectedCam] = useState<string>("");
  const [cameraPreviewStream, setCameraPreviewStream] =
    useState<MediaStream | null>(null);

  const previewVideoRef = useCallback((node: HTMLVideoElement | null) => {
    if (node && cameraPreviewStream) {
      node.srcObject = cameraPreviewStream;
    }
  }, [cameraPreviewStream]);

  useEffect(() => {
    getAvailableDevices()
      .then(({ cameras: cams, microphones: mics }) => {
        setMicrophones(mics);
        setCameras(cams);
        if (mics.length > 0) setSelectedMic(mics[0].deviceId);
        if (cams.length > 0) setSelectedCam(cams[0].deviceId);

        // If no camera available, disable camera by default
        if (cams.length === 0) setEnableCamera(false);
        // If no mic available, disable mic by default
        if (mics.length === 0) setEnableMic(false);
      })
      .catch(() => {
        setEnableCamera(false);
        setEnableMic(false);
      });
  }, []);

  // Camera preview
  useEffect(() => {
    if (enableCamera && cameras.length > 0) {
      navigator.mediaDevices
        .getUserMedia({
          video: {
            deviceId: selectedCam ? { exact: selectedCam } : undefined,
            width: { ideal: 320 },
            height: { ideal: 240 },
          },
          audio: false,
        })
        .then((stream) => {
          setCameraPreviewStream(stream);
        })
        .catch(() => {
          setCameraPreviewStream(null);
        });
    } else {
      // Stop any existing preview
      if (cameraPreviewStream) {
        cameraPreviewStream.getTracks().forEach((t) => t.stop());
        setCameraPreviewStream(null);
      }
    }

    return () => {
      // Cleanup on unmount or when camera toggled off
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableCamera, selectedCam, cameras.length]);

  // Cleanup preview stream on unmount
  useEffect(() => {
    return () => {
      cameraPreviewStream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-6 animate-slide-up">
      {/* Record Screen header */}
      <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-soft">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-600 text-white shadow-purple">
            <Monitor className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-lg font-semibold">Screen Recording</h3>
            <p className="text-sm text-muted-foreground">
              Record your entire screen with optional camera and microphone
            </p>
          </div>
        </div>
      </div>

      {/* Options */}
      <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-soft space-y-5">
        {/* Camera toggle */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-xl transition-colors duration-200",
                  enableCamera
                    ? "bg-violet-100 text-violet-600"
                    : "bg-gray-100 text-gray-400",
                )}
              >
                {enableCamera ? (
                  <Camera className="h-4 w-4" />
                ) : (
                  <VideoOff className="h-4 w-4" />
                )}
              </div>
              <div>
                <Label className="text-sm font-medium">Camera</Label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {cameras.length === 0
                    ? "No camera detected"
                    : "Show webcam bubble overlay"}
                </p>
              </div>
            </div>
            <Switch
              checked={enableCamera}
              onCheckedChange={setEnableCamera}
              disabled={cameras.length === 0}
            />
          </div>

          {/* Camera preview */}
          {enableCamera && cameraPreviewStream && (
            <div className="ml-12">
              <div className="relative w-32 h-24 rounded-xl overflow-hidden bg-black border border-gray-200">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
              </div>

              {/* Camera device selector (only if multiple cameras) */}
              {cameras.length > 1 && (
                <div className="mt-2">
                  <Select value={selectedCam} onValueChange={setSelectedCam}>
                    <SelectTrigger className="rounded-xl border-gray-200 h-9 text-xs w-64">
                      <SelectValue placeholder="Select camera" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl">
                      {cameras.map((cam, idx) => (
                        <SelectItem
                          key={cam.deviceId || `cam-${idx}`}
                          value={cam.deviceId || `cam-${idx}`}
                        >
                          {cam.label || `Camera ${idx + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className="border-t border-gray-100" />

        {/* Microphone toggle */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-xl transition-colors duration-200",
                  enableMic
                    ? "bg-violet-100 text-violet-600"
                    : "bg-gray-100 text-gray-400",
                )}
              >
                {enableMic ? (
                  <Mic className="h-4 w-4" />
                ) : (
                  <MicOff className="h-4 w-4" />
                )}
              </div>
              <div>
                <Label className="text-sm font-medium">Microphone</Label>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {microphones.length === 0
                    ? "No microphone detected"
                    : "Record audio from your microphone"}
                </p>
              </div>
            </div>
            <Switch
              checked={enableMic}
              onCheckedChange={setEnableMic}
              disabled={microphones.length === 0}
            />
          </div>

          {/* Microphone device selector + test */}
          {enableMic && (
            <div className="ml-12 space-y-2">
              {microphones.length > 1 && (
                <Select value={selectedMic} onValueChange={setSelectedMic}>
                  <SelectTrigger className="rounded-xl border-gray-200 h-9 text-xs w-64">
                    <SelectValue placeholder="Select microphone" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl">
                    {microphones.map((mic, idx) => (
                      <SelectItem
                        key={mic.deviceId || `mic-${idx}`}
                        value={mic.deviceId || `mic-${idx}`}
                      >
                        {mic.label || `Microphone ${idx + 1}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <MicTest />
            </div>
          )}
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex gap-3">
        <button
          onClick={onCancel}
          className="h-12 px-6 rounded-xl border border-gray-200 bg-white text-sm font-medium text-foreground hover:bg-gray-50 transition-all duration-200"
        >
          Cancel
        </button>
        <button
          className="flex-1 h-12 rounded-xl bg-violet-600 text-sm font-semibold text-white shadow-purple hover:bg-violet-700 transition-all duration-200 flex items-center justify-center gap-2"
          onClick={() => {
            // Stop the camera preview before starting the actual recording
            cameraPreviewStream?.getTracks().forEach((t) => t.stop());
            onSelect("screen", enableCamera, enableMic);
          }}
        >
          <div className="h-3 w-3 rounded-full bg-red-400 animate-pulse" />
          Start Recording
        </button>
      </div>
    </div>
  );
}

/** Mic test — shows a live volume meter */
function MicTest() {
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);
  const animRef = useRef<number>(0);

  const startTest = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setTesting(true);

      const audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setLevel(Math.min(100, Math.round((avg / 128) * 100)));
        animRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setTesting(false);
    }
  };

  const stopTest = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    cancelAnimationFrame(animRef.current);
    setLevel(0);
    setTesting(false);
  };

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      cancelAnimationFrame(animRef.current);
    };
  }, []);

  if (!testing) {
    return (
      <button
        onClick={startTest}
        className="text-xs font-medium text-violet-600 hover:text-violet-700 transition-colors"
      >
        Test microphone
      </button>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
        <div
          className="h-full bg-gradient-to-r from-green-400 via-yellow-400 to-red-400 rounded-full transition-all duration-75"
          style={{ width: `${level}%` }}
        />
      </div>
      <span className="text-[10px] text-muted-foreground w-8">
        {level > 0 ? "OK" : "..."}
      </span>
      <button
        onClick={stopTest}
        className="text-xs font-medium text-red-500 hover:text-red-600"
      >
        Stop
      </button>
    </div>
  );
}
