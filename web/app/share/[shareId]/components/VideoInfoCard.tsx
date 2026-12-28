"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Eye, Pencil, Check, X, Share2 } from "lucide-react";
import { toast } from "sonner";
import { videosApi } from "@/lib/api";
import type { Video } from "@/lib/api";
import { formatNumber, formatRelativeTime, formatDuration } from "@/lib/utils";
import { ReactionBar } from "@/components/comments/ReactionBar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ShareModal } from "@/components/video/ShareModal";

interface VideoInfoCardProps {
  video: Video;
  currentTime: number;
  isOwner: boolean;
  onVideoUpdated: () => void;
}

export function VideoInfoCard({
  video,
  currentTime,
  isOwner,
  onVideoUpdated,
}: VideoInfoCardProps) {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(video.title);
  const [shareOpen, setShareOpen] = useState(false);

  const titleMutation = useMutation({
    mutationFn: (newTitle: string) =>
      videosApi.update(video.id, { title: newTitle }),
    onSuccess: () => {
      setIsEditingTitle(false);
      onVideoUpdated();
      toast.success("Title updated");
    },
    onError: () => toast.error("Failed to update title"),
  });

  const startEditing = () => {
    setTitleValue(video.title);
    setIsEditingTitle(true);
  };

  const saveTitle = () => {
    const trimmedTitle = titleValue.trim();
    if (trimmedTitle && trimmedTitle !== video.title) {
      titleMutation.mutate(trimmedTitle);
    } else {
      setIsEditingTitle(false);
    }
  };

  const creatorInitials = video.user?.name
    ? video.user.name
        .split(" ")
        .map((part) => part[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  return (
    <div className="rounded-2xl bg-white p-6 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {isEditingTitle ? (
            <div className="flex items-center gap-2">
              <input
                value={titleValue}
                onChange={(event) => setTitleValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveTitle();
                  if (event.key === "Escape") setIsEditingTitle(false);
                }}
                className="h-10 flex-1 rounded-xl border border-violet-200 bg-white px-3 text-xl font-bold focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                autoFocus
              />
              <button
                onClick={saveTitle}
                disabled={titleMutation.isPending}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 transition-colors"
              >
                <Check className="h-4 w-4" />
              </button>
              <button
                onClick={() => setIsEditingTitle(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="group flex items-center gap-2">
              <h1 className="text-xl font-bold">{video.title}</h1>
              {isOwner && (
                <button
                  onClick={startEditing}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 opacity-0 transition-all hover:bg-violet-50 hover:text-violet-600 group-hover:opacity-100"
                  aria-label="Edit title"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
        {isOwner && (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => setShareOpen(true)}
          >
            <Share2 className="h-4 w-4 mr-1" />
            Share
          </Button>
        )}
      </div>

      <div className="mt-2 flex items-center gap-4 text-sm text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <Avatar className="h-6 w-6">
            <AvatarFallback className="bg-violet-100 text-[9px] font-semibold text-violet-700">
              {creatorInitials}
            </AvatarFallback>
          </Avatar>
          <span className="font-medium text-foreground">{video.user?.name}</span>
        </div>
        <div className="flex items-center gap-1">
          <Eye className="h-3.5 w-3.5" />
          {formatNumber(video.viewCount)} views
        </div>
        <span>{formatRelativeTime(video.createdAt)}</span>
        {video.duration && <span>{formatDuration(video.duration)}</span>}
      </div>
      <div className="mt-3">
        <ReactionBar
          videoId={video.id}
          currentTime={currentTime}
          sharePass={video.sharePass}
        />
      </div>
      {video.description && (
        <p className="mt-3 text-sm text-muted-foreground">
          {video.description}
        </p>
      )}

      {isOwner && (
        <ShareModal
          videoId={video.id}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      )}
    </div>
  );
}
