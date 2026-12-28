"use client";

import React, { useState, useRef, useEffect } from "react";
import { Search, Copy, Check } from "lucide-react";
import type { Transcript } from "@/lib/api";
import { formatDuration } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "sonner";

interface TranscriptPanelProps {
  transcript: Transcript | null;
  currentTime?: number;
  onSeek: (time: number) => void;
}

export function TranscriptPanel({
  transcript,
  currentTime = 0,
  onSeek,
}: TranscriptPanelProps) {
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);

  const segments = transcript?.segments || [];

  const filteredSegments = search
    ? segments.filter((s) =>
        s.text.toLowerCase().includes(search.toLowerCase()),
      )
    : segments;

  const activeIndex = segments.findIndex(
    (s) => currentTime >= s.start && currentTime < s.end,
  );

  useEffect(() => {
    if (activeRef.current && !search) {
      activeRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeIndex, search]);

  const handleCopyAll = async () => {
    if (transcript?.fullText) {
      await navigator.clipboard.writeText(transcript.fullText);
      setCopied(true);
      toast.success("Transcript copied");
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!transcript || segments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm text-muted-foreground">
          No transcript available for this video.
        </p>
        <p className="text-xs text-muted-foreground mt-1">
          Transcripts are generated automatically after upload.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 py-3">
      {/* Search + Copy */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search transcript..."
            className="pl-9 h-8 text-sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button variant="outline" size="sm" className="h-8" onClick={handleCopyAll}>
          {copied ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>

      {/* Segments */}
      <ScrollArea className="h-[400px]">
        <div className="space-y-0.5 pr-4">
          {filteredSegments.map((segment, i) => {
            const originalIndex = segments.indexOf(segment);
            const isActive = originalIndex === activeIndex;

            return (
              <button
                key={i}
                ref={isActive ? activeRef : undefined}
                className={`w-full text-left rounded-md px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-muted text-foreground"
                }`}
                onClick={() => onSeek(segment.start)}
              >
                <span className="font-mono text-xs text-muted-foreground mr-2">
                  {formatDuration(segment.start)}
                </span>
                <span>{segment.text}</span>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
