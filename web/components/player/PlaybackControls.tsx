"use client";

import React, { useState } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  PictureInPicture2,
} from "lucide-react";
import { formatDuration } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface QualityLevel {
  index: number;
  height: number;
  label: string;
}

interface PlaybackControlsProps {
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  isFullscreen: boolean;
  qualities: QualityLevel[];
  currentQuality: number;
  onPlayPause: () => void;
  onVolumeChange: (volume: number) => void;
  onMuteToggle: () => void;
  onPlaybackRateChange: (rate: number) => void;
  onQualityChange: (levelIndex: number) => void;
  onFullscreen: () => void;
  onPiP: () => void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function PlaybackControls({
  playing,
  currentTime,
  duration,
  volume,
  muted,
  playbackRate,
  isFullscreen,
  qualities,
  currentQuality,
  onPlayPause,
  onVolumeChange,
  onMuteToggle,
  onPlaybackRateChange,
  onQualityChange,
  onFullscreen,
  onPiP,
}: PlaybackControlsProps) {
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);

  return (
    <div className="flex items-center gap-2 text-white">
      {/* Play/Pause */}
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-full text-white hover:bg-white/15 hover:text-white"
        onClick={onPlayPause}
      >
        {playing ? (
          <Pause className="h-5 w-5 fill-current" />
        ) : (
          <Play className="h-5 w-5 fill-current" />
        )}
      </Button>

      {/* Volume */}
      <div
        className="flex items-center"
        onMouseEnter={() => setShowVolumeSlider(true)}
        onMouseLeave={() => setShowVolumeSlider(false)}
      >
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 rounded-full text-white hover:bg-white/15 hover:text-white"
          onClick={onMuteToggle}
        >
          {muted || volume === 0 ? (
            <VolumeX className="h-5 w-5" />
          ) : (
            <Volume2 className="h-5 w-5" />
          )}
        </Button>

        <div
          className={`overflow-hidden transition-all duration-200 ${
            showVolumeSlider ? "w-24 opacity-100" : "w-0 opacity-0"
          }`}
        >
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={muted ? 0 : volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            className="h-1 w-full cursor-pointer accent-white"
          />
        </div>
      </div>

      {/* Time */}
      <span className="text-sm font-medium text-white whitespace-nowrap px-2">
        {formatDuration(currentTime)} / {formatDuration(duration || 0)}
      </span>

      <div className="flex-1" />

      {/* Speed selector */}
      <div className="relative">
        <Button
          variant="ghost"
          size="sm"
          className="h-10 px-3 text-sm font-semibold text-white hover:bg-white/15 hover:text-white rounded-full"
          onClick={() => {
            setShowSpeedMenu(!showSpeedMenu);
            setShowQualityMenu(false);
          }}
        >
          {playbackRate}x
        </Button>

        {showSpeedMenu && (
          <div className="absolute bottom-full right-0 mb-2 rounded-md bg-black/90 backdrop-blur-sm border border-white/10 py-1 min-w-[80px]">
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-white/10 ${
                  playbackRate === rate ? "text-violet-400 font-medium" : "text-white"
                }`}
                onClick={() => {
                  onPlaybackRateChange(rate);
                  setShowSpeedMenu(false);
                }}
              >
                {rate}x
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Quality selector */}
      {qualities.length > 0 && (
        <div className="relative">
          <Button
            variant="ghost"
            size="sm"
            className="h-10 px-3 text-sm font-semibold text-white hover:bg-white/15 hover:text-white rounded-full"
            onClick={() => {
              setShowQualityMenu(!showQualityMenu);
              setShowSpeedMenu(false);
            }}
          >
            {currentQuality === -1
              ? "Auto"
              : qualities.find((q) => q.index === currentQuality)?.label ||
                "Auto"}
          </Button>

          {showQualityMenu && (
            <div className="absolute bottom-full right-0 mb-2 rounded-md bg-black/90 backdrop-blur-sm border border-white/10 py-1 min-w-[80px]">
              {qualities.map((q) => (
                <button
                  key={q.index}
                  className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-white/10 ${
                    currentQuality === q.index
                      ? "text-violet-400 font-medium"
                      : "text-white"
                  }`}
                  onClick={() => {
                    onQualityChange(q.index);
                    setShowQualityMenu(false);
                  }}
                >
                  {q.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PiP */}
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-full text-white hover:bg-white/15 hover:text-white"
        onClick={onPiP}
      >
        <PictureInPicture2 className="h-5 w-5" />
      </Button>

      {/* Fullscreen */}
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-full text-white hover:bg-white/15 hover:text-white"
        onClick={onFullscreen}
      >
        {isFullscreen ? (
          <Minimize className="h-5 w-5" />
        ) : (
          <Maximize className="h-5 w-5" />
        )}
      </Button>
    </div>
  );
}
