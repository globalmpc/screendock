"use client";

import { Share2, Download, Trash2 } from "lucide-react";
import { cn, formatDuration, formatRelativeTime, formatNumber } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ReactionBar } from "@/components/comments/ReactionBar";
import type { Video } from "@/lib/api";

interface VideoInfoHeaderProps {
  video: Video;
  videoId: string;
  currentTime: number;
  isCreator: boolean;
  editingTitle: boolean;
  setEditingTitle: (value: boolean) => void;
  titleValue: string;
  setTitleValue: (value: string) => void;
  onSubmitTitle: (title: string) => void;
  onShare: () => void;
  onDelete: () => void;
}

export function VideoInfoHeader({
  video,
  videoId,
  currentTime,
  isCreator,
  editingTitle,
  setEditingTitle,
  titleValue,
  setTitleValue,
  onSubmitTitle,
  onShare,
  onDelete,
}: VideoInfoHeaderProps) {
  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          {editingTitle ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (titleValue.trim()) onSubmitTitle(titleValue.trim());
              }}
              className="flex items-center gap-2"
            >
              <input
                autoFocus
                value={titleValue}
                onChange={(e) => setTitleValue(e.target.value)}
                onBlur={() => {
                  if (titleValue.trim() && titleValue.trim() !== video.title) {
                    onSubmitTitle(titleValue.trim());
                  } else {
                    setEditingTitle(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditingTitle(false);
                }}
                className="text-xl font-bold bg-transparent border-b-2 border-violet-400 outline-none w-full py-0.5"
              />
            </form>
          ) : (
            <h1
              className={cn(
                "text-xl font-bold",
                isCreator &&
                  "cursor-pointer hover:text-violet-700 transition-colors border-b-2 border-transparent hover:border-violet-200",
              )}
              onDoubleClick={() => {
                if (isCreator) {
                  setTitleValue(video.title);
                  setEditingTitle(true);
                }
              }}
              title={isCreator ? "Double-click to edit" : undefined}
            >
              {video.title}
            </h1>
          )}
          <div className="mt-1 flex items-center gap-3 text-sm text-muted-foreground">
            <span>{formatNumber(video.viewCount)} views</span>
            <span>{formatRelativeTime(video.createdAt)}</span>
            {video.duration && <span>{formatDuration(video.duration)}</span>}
            <Badge variant={video.status === "READY" ? "default" : "secondary"}>
              {video.status}
            </Badge>
          </div>

          <div className="mt-3">
            <ReactionBar videoId={videoId} currentTime={currentTime} />
          </div>
        </div>

        <div className="flex gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={onShare}>
            <Share2 className="h-4 w-4 mr-1" />
            Share
          </Button>
          {video.playbackUrl && (
            <Button variant="outline" size="sm" asChild>
              <a href={video.playbackUrl} download>
                <Download className="h-4 w-4 mr-1" />
                Download
              </a>
            </Button>
          )}
          {isCreator && (
            <Button
              variant="outline"
              size="sm"
              className="text-red-600 hover:text-red-700"
              onClick={onDelete}
            >
              <Trash2 className="h-4 w-4 mr-1" />
              Delete
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
