"use client";

import React, { useRef, useState, useCallback } from "react";
import type { VideoPreviewSprite } from "@/lib/api";
import { formatDuration } from "@/lib/utils";

interface ProgressBarProps {
  currentTime: number;
  duration: number;
  buffered: number;
  chapters?: Array<{ time: number; title: string }>;
  reactions?: Array<{ emoji: string; timestamp: number }>;
  previewSprite?: VideoPreviewSprite | null;
  onSeek: (time: number) => void;
}

const PREVIEW_DISPLAY_WIDTH = 240;

function spritePreviewStyle(
  sprite: VideoPreviewSprite,
  timeSeconds: number,
): React.CSSProperties {
  const frameIndex = Math.min(
    sprite.frameCount - 1,
    Math.max(0, Math.floor(timeSeconds / sprite.intervalSeconds)),
  );
  const column = frameIndex % sprite.columns;
  const row = Math.floor(frameIndex / sprite.columns);
  const scale = PREVIEW_DISPLAY_WIDTH / sprite.tileWidth;

  return {
    width: PREVIEW_DISPLAY_WIDTH,
    height: Math.round(sprite.tileHeight * scale),
    backgroundImage: `url(${sprite.url})`,
    backgroundPosition: `-${Math.round(column * sprite.tileWidth * scale)}px -${Math.round(row * sprite.tileHeight * scale)}px`,
    backgroundSize: `${Math.round(sprite.columns * sprite.tileWidth * scale)}px auto`,
    backgroundRepeat: "no-repeat",
  };
}

export function ProgressBar({
  currentTime,
  duration,
  buffered,
  chapters,
  reactions,
  previewSprite,
  onSeek,
}: ProgressBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const getTimeFromEvent = useCallback(
    (e: React.MouseEvent | MouseEvent) => {
      const bar = barRef.current;
      if (!bar || !duration) return 0;
      const rect = bar.getBoundingClientRect();
      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      return (x / rect.width) * duration;
    },
    [duration],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      const time = getTimeFromEvent(e);
      setHoverTime(time);
      const bar = barRef.current;
      if (bar) {
        const rect = bar.getBoundingClientRect();
        setHoverX(e.clientX - rect.left);
      }
    },
    [getTimeFromEvent],
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      setIsDragging(true);
      const time = getTimeFromEvent(e);
      onSeek(time);

      const handleMouseMoveGlobal = (ev: MouseEvent) => {
        const t = getTimeFromEvent(ev);
        onSeek(t);
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        document.removeEventListener("mousemove", handleMouseMoveGlobal);
        document.removeEventListener("mouseup", handleMouseUp);
      };

      document.addEventListener("mousemove", handleMouseMoveGlobal);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [getTimeFromEvent, onSeek],
  );

  const progress = duration ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration ? (buffered / duration) * 100 : 0;

  return (
    <div className="relative py-2 group/progress">
      {/* Reaction indicators */}
      {reactions && reactions.length > 0 && (
        <div className="absolute -top-5 left-0 right-0 h-5 pointer-events-none">
          {reactions.map((r, i) => {
            const pos = duration ? (r.timestamp / duration) * 100 : 0;
            return (
              <span
                key={i}
                className="absolute text-xs -translate-x-1/2"
                style={{ left: `${pos}%` }}
              >
                {r.emoji}
              </span>
            );
          })}
        </div>
      )}

      {/* Progress bar */}
      <div
        ref={barRef}
        className="relative h-1.5 cursor-pointer rounded-full bg-white/30 transition-all group-hover/progress:h-2.5"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverTime(null)}
        onMouseDown={handleMouseDown}
      >
        {/* Buffered */}
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-white/30"
          style={{ width: `${bufferedPercent}%` }}
        />

        {/* Progress */}
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-violet-500"
          style={{ width: `${progress}%` }}
        />

        {/* Thumb */}
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-4 w-4 rounded-full bg-violet-500 shadow-lg opacity-0 transition-opacity group-hover/progress:opacity-100"
          style={{ left: `${progress}%` }}
        />

        {/* Chapter markers */}
        {chapters?.map((ch, i) => {
          const pos = duration ? (ch.time / duration) * 100 : 0;
          return (
            <div
              key={i}
              className="absolute top-1/2 -translate-y-1/2 h-2 w-1 rounded-full bg-white/60"
              style={{ left: `${pos}%` }}
            />
          );
        })}

        {/* Hover preview: frame thumbnail (when sprite available) + timestamp */}
        {hoverTime !== null && previewSprite ? (
          <div
            className="pointer-events-none absolute bottom-4 flex -translate-x-1/2 flex-col items-center gap-1"
            style={{
              left: `clamp(${PREVIEW_DISPLAY_WIDTH / 2}px, ${hoverX}px, calc(100% - ${PREVIEW_DISPLAY_WIDTH / 2}px))`,
            }}
          >
            <div
              className="overflow-hidden rounded-lg border-2 border-white/90 shadow-xl"
              style={spritePreviewStyle(previewSprite, hoverTime)}
            />
            <div className="rounded bg-black/90 px-2 py-0.5 text-xs text-white whitespace-nowrap">
              {formatDuration(hoverTime)}
            </div>
          </div>
        ) : hoverTime !== null ? (
          <div
            className="pointer-events-none absolute -top-8 -translate-x-1/2 rounded bg-black/90 px-2 py-0.5 text-xs text-white whitespace-nowrap"
            style={{ left: `${hoverX}px` }}
          >
            {formatDuration(hoverTime)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
