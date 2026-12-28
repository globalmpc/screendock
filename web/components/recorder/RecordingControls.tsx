"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Pause,
  Play,
  Square,
  Mic,
  MicOff,
  Camera,
  CameraOff,
} from "lucide-react";
import { formatDuration } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface RecordingControlsProps {
  elapsed: number;
  isPaused: boolean;
  isMicMuted: boolean;
  isCameraOff: boolean;
  onPauseResume: () => void;
  onStop: () => void;
  onMicToggle: () => void;
  onCameraToggle: () => void;
}

const BAR_WIDTH = 72;
const BAR_HEIGHT_EXPANDED = 340;
const COLLAPSE_DELAY_MS = 2500;

export function RecordingControls({
  elapsed,
  isPaused,
  isMicMuted,
  isCameraOff,
  onPauseResume,
  onStop,
  onMicToggle,
  onCameraToggle,
}: RecordingControlsProps) {
  const [pos, setPos] = useState({ x: 16, y: -1 });
  const [expanded, setExpanded] = useState(true);
  const posRef = useRef(pos);
  const draggingRef = useRef(false);
  const dragOffsetRef = useRef({ x: 0, y: 0 });
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  useEffect(() => {
    setPos({ x: 16, y: Math.max(16, window.innerHeight / 2 - BAR_HEIGHT_EXPANDED / 2) });
  }, []);

  const scheduleCollapse = useCallback(() => {
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = setTimeout(() => setExpanded(false), COLLAPSE_DELAY_MS);
  }, []);

  useEffect(() => {
    scheduleCollapse();
    return () => {
      if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    };
  }, [scheduleCollapse]);

  const handleMouseEnter = () => {
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    setExpanded(true);
  };

  const handleMouseLeave = () => {
    if (!draggingRef.current) scheduleCollapse();
  };

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    draggingRef.current = true;
    dragOffsetRef.current = {
      x: e.clientX - posRef.current.x,
      y: e.clientY - posRef.current.y,
    };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const newX = Math.max(
        8,
        Math.min(window.innerWidth - BAR_WIDTH - 8, ev.clientX - dragOffsetRef.current.x),
      );
      const newY = Math.max(
        8,
        Math.min(window.innerHeight - 80, ev.clientY - dragOffsetRef.current.y),
      );
      posRef.current = { x: newX, y: newY };
      setPos({ x: newX, y: newY });
    };

    const handleMouseUp = () => {
      draggingRef.current = false;
      scheduleCollapse();
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  }, [scheduleCollapse]);

  if (pos.y === -1) return null;

  return (
    <div
      className="fixed z-50 select-none"
      style={{
        left: pos.x,
        top: pos.y,
        cursor: draggingRef.current ? "grabbing" : "grab",
        transition: draggingRef.current ? "none" : "left 0.2s ease, top 0.2s ease",
      }}
      onMouseDown={handleMouseDown}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="flex flex-col items-center gap-0 rounded-full bg-background/95 backdrop-blur-sm border shadow-2xl px-3 py-3 transition-all duration-300">
        {/* Collapsible top section: timer + pause */}
        <div
          className="flex flex-col items-center gap-4 overflow-hidden transition-all duration-300 ease-in-out"
          style={{
            maxHeight: expanded ? 140 : 0,
            opacity: expanded ? 1 : 0,
            marginBottom: expanded ? 12 : 0,
          }}
        >
          <div className="flex flex-col items-center gap-1 pt-2">
            <div className="h-2.5 w-2.5 rounded-full bg-red-600 animate-pulse" />
            <span className="font-mono text-xs font-medium">
              {formatDuration(elapsed)}
            </span>
          </div>

          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10 rounded-full"
            onClick={onPauseResume}
          >
            {isPaused ? (
              <Play className="h-5 w-5" />
            ) : (
              <Pause className="h-5 w-5" />
            )}
          </Button>
        </div>

        {/* Stop — always visible */}
        <Button
          variant="ghost"
          size="icon"
          className="h-12 w-12 rounded-full bg-violet-600 hover:bg-violet-700 text-white shadow-purple shrink-0"
          onClick={onStop}
        >
          <Square className="h-5 w-5 fill-current" />
        </Button>

        {/* Collapsible bottom section: mic + camera */}
        <div
          className="flex flex-col items-center gap-4 overflow-hidden transition-all duration-300 ease-in-out"
          style={{
            maxHeight: expanded ? 120 : 0,
            opacity: expanded ? 1 : 0,
            marginTop: expanded ? 12 : 0,
          }}
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10 rounded-full"
            onClick={onMicToggle}
          >
            {isMicMuted ? (
              <MicOff className="h-5 w-5 text-red-500" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10 rounded-full pb-1"
            onClick={onCameraToggle}
          >
            {isCameraOff ? (
              <CameraOff className="h-5 w-5 text-red-500" />
            ) : (
              <Camera className="h-5 w-5" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
