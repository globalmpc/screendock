"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Play, Loader2, Trash2, MoreVertical, FolderInput } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Video } from "@/lib/api";
import { videosApi, foldersApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDuration, formatRelativeTime, formatNumber } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";

interface VideoCardProps {
  video: Video;
}

export function VideoCard({ video }: VideoCardProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [showMenu, setShowMenu] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  const isOwner = user?.id === video.user?.id;

  const deleteMutation = useMutation({
    mutationFn: () => videosApi.delete(video.id),
    onSuccess: () => {
      toast.success("Video deleted");
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      queryClient.invalidateQueries({ queryKey: ["videos-shared"] });
      queryClient.invalidateQueries({ queryKey: ["folder-videos"] });
      setShowConfirm(false);
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to delete video");
    },
  });

  const moveMutation = useMutation({
    mutationFn: (folderId: string | null) => videosApi.update(video.id, { folderId }),
    onSuccess: () => {
      toast.success("Video moved");
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      queryClient.invalidateQueries({ queryKey: ["folder-videos"] });
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      setShowFolderPicker(false);
    },
    onError: () => toast.error("Failed to move video"),
  });

  const { data: foldersData } = useQuery({
    queryKey: ["folders"],
    queryFn: () => foldersApi.list(),
    enabled: showFolderPicker,
  });

  const initials = video.user?.name
    ? video.user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  const isProcessing =
    video.status === "PROCESSING" ||
    video.status === "UPLOADING" ||
    video.status === "TRANSCRIBING" ||
    video.status === "SUMMARIZING";

  return (
    <>
      <div className="group relative block">
        <Link href={`/videos/${video.id}`}>
          {/* Thumbnail */}
          <div className="relative aspect-video overflow-hidden rounded-xl bg-gray-100 border border-gray-100 shadow-soft transition-all duration-300 group-hover:shadow-soft-lg group-hover:border-gray-200">
            {video.thumbnailUrl ? (
              <img
                src={video.thumbnailUrl}
                alt={video.title}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-50 to-indigo-100">
                <Play className="h-8 w-8 text-violet-300" />
              </div>
            )}

            {/* Play overlay on hover */}
            <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-all duration-300 group-hover:bg-black/15">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-600/90 backdrop-blur-sm opacity-0 scale-90 transition-all duration-300 group-hover:opacity-100 group-hover:scale-100 shadow-lg">
                <Play className="h-5 w-5 text-white ml-0.5" fill="white" />
              </div>
            </div>

            {/* Processing indicator */}
            {isProcessing && (
              <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 rounded-full bg-black/70 backdrop-blur-sm px-2.5 py-1 text-[11px] font-medium text-white">
                <Loader2 className="h-3 w-3 animate-spin" />
                {video.status === "UPLOADING"
                  ? "Uploading"
                  : video.status === "TRANSCRIBING"
                    ? "Transcribing"
                    : video.status === "SUMMARIZING"
                      ? "Summarizing"
                      : "Processing"}
              </div>
            )}

            {/* Duration badge */}
            {video.duration && !isProcessing && (
              <div className="absolute bottom-2.5 right-2.5 rounded-full bg-black/70 backdrop-blur-sm px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums">
                {formatDuration(video.duration)}
              </div>
            )}
          </div>
        </Link>

        {/* Menu button (owner/admin only) */}
        {isOwner && (
          <div className="absolute top-2.5 right-2.5 z-10">
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowMenu(!showMenu);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/60 backdrop-blur-sm text-white opacity-0 group-hover:opacity-100 hover:bg-black/80 transition-all duration-200"
            >
              <MoreVertical className="h-4 w-4" />
            </button>

            {showMenu && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setShowMenu(false)}
                />
                <div className="absolute right-0 top-10 z-20 w-44 rounded-xl bg-white border border-gray-100 shadow-lg py-1 animate-scale-in">
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowMenu(false);
                      setShowFolderPicker(true);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-gray-50 transition-colors"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                    Move to Folder
                  </button>
                  <button
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowMenu(false);
                      setShowConfirm(true);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Video
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Info */}
        <Link href={`/videos/${video.id}`}>
          <div className="mt-3 flex gap-2.5">
            <Avatar className="h-7 w-7 shrink-0 mt-0.5 ring-1 ring-gray-100">
              <AvatarImage src={video.user?.avatar || undefined} />
              <AvatarFallback className="bg-violet-100 text-[10px] font-semibold text-violet-700">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[13px] leading-snug line-clamp-2 text-foreground group-hover:text-violet-700 transition-colors duration-200">
                {video.title}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {video.user?.name}
              </p>
              <p className="text-xs text-muted-foreground">
                {formatNumber(video.viewCount)} views
                {" \u00B7 "}
                {formatRelativeTime(video.createdAt)}
              </p>
            </div>
          </div>
        </Link>
      </div>

      {/* Delete Confirmation Modal */}
      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 mb-4">
              <Trash2 className="h-5 w-5 text-red-600" />
            </div>
            <h3 className="text-lg font-semibold">Delete Video</h3>
            <p className="text-sm text-muted-foreground mt-1.5">
              Are you sure you want to delete &ldquo;{video.title}&rdquo;? This action cannot be undone.
            </p>
            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setShowConfirm(false)}
                className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-medium hover:bg-gray-50 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => deleteMutation.mutate()}
                disabled={deleteMutation.isPending}
                className="flex-1 h-10 rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50 transition-all"
              >
                {deleteMutation.isPending ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Folder Picker Modal */}
      {showFolderPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-xl animate-scale-in">
            <h3 className="text-base font-semibold mb-3">Move to Folder</h3>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              <button
                onClick={() => moveMutation.mutate(null)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                  !video.folderId ? "bg-violet-50 text-violet-700 font-medium" : "hover:bg-gray-50"
                }`}
              >
                No Folder
              </button>
              {(foldersData?.data || []).map((folder) => (
                <button
                  key={folder.id}
                  onClick={() => moveMutation.mutate(folder.id)}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                    video.folderId === folder.id ? "bg-violet-50 text-violet-700 font-medium" : "hover:bg-gray-50"
                  }`}
                >
                  <FolderInput className="h-3.5 w-3.5 text-violet-500" />
                  {folder.name}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowFolderPicker(false)}
              className="w-full mt-3 h-9 rounded-xl border border-gray-200 text-sm font-medium hover:bg-gray-50 transition-all"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
