"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reactionsApi, type Reaction } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";

const EMOJIS = [
  { emoji: "\uD83D\uDC4D", label: "thumbs up" },
  { emoji: "\uD83D\uDD25", label: "fire" },
  { emoji: "\u2764\uFE0F", label: "heart" },
  { emoji: "\uD83D\uDE02", label: "laugh" },
  { emoji: "\uD83C\uDF89", label: "party" },
];

interface ReactionBarProps {
  videoId: string;
  currentTime: number;
  // Share page, PASSWORD videos: the pass the share API issued
  sharePass?: string;
}

export function ReactionBar({ videoId, currentTime, sharePass }: ReactionBarProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [hoveredEmoji, setHoveredEmoji] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["reactions", videoId],
    queryFn: () => reactionsApi.list(videoId, sharePass),
  });

  const createMutation = useMutation({
    mutationFn: (emoji: string) =>
      reactionsApi.create(
        videoId,
        { emoji, timestamp: Math.floor(currentTime) },
        sharePass,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reactions", videoId] });
    },
  });

  const reactions: Reaction[] = data?.data || [];

  // Group reactions by emoji
  const emojiGroups = EMOJIS.map(({ emoji, label }) => {
    const emojiReactions = reactions.filter((r) => r.emoji === emoji);
    const userReacted = emojiReactions.some((r) => r.userId === user?.id);
    const names = emojiReactions.map((r) => r.user?.name || "Someone");
    return { emoji, label, count: emojiReactions.length, userReacted, names };
  });

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {emojiGroups.map(({ emoji, label, count, userReacted, names }) => (
        <div key={label} className="relative">
          <button
            className={cn(
              "inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-sm transition-all duration-150",
              count > 0
                ? userReacted
                  ? "border-violet-300 bg-violet-50 hover:bg-violet-100"
                  : "border-gray-200 bg-white hover:bg-gray-50"
                : "border-gray-200 bg-white hover:bg-gray-50 opacity-70 hover:opacity-100",
            )}
            onClick={() => createMutation.mutate(emoji)}
            disabled={createMutation.isPending}
            onMouseEnter={() => count > 0 && setHoveredEmoji(emoji)}
            onMouseLeave={() => setHoveredEmoji(null)}
          >
            <span className="text-base leading-none">{emoji}</span>
            {count > 0 && (
              <span className={cn(
                "text-xs font-medium",
                userReacted ? "text-violet-700" : "text-muted-foreground",
              )}>
                {count}
              </span>
            )}
          </button>

          {/* Tooltip showing who reacted */}
          {hoveredEmoji === emoji && names.length > 0 && (
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 animate-fade-in">
              <div className="rounded-lg bg-gray-900 text-white text-xs px-3 py-2 shadow-lg whitespace-nowrap max-w-[200px]">
                <p className="font-medium truncate">
                  {names.length <= 3
                    ? names.join(", ")
                    : `${names.slice(0, 2).join(", ")} +${names.length - 2} more`}
                </p>
                <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-px">
                  <div className="border-4 border-transparent border-t-gray-900" />
                </div>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
