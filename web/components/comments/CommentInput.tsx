"use client";

import React, { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { commentsApi } from "@/lib/api";
import { formatDuration } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

interface CommentInputProps {
  videoId: string;
  currentTime: number;
  parentId?: string;
  onSuccess: () => void;
  onCancel?: () => void;
  compact?: boolean;
}

export function CommentInput({
  videoId,
  currentTime,
  parentId,
  onSuccess,
  onCancel,
  compact = false,
}: CommentInputProps) {
  const [content, setContent] = useState("");
  const [attachTimestamp, setAttachTimestamp] = useState(true);

  const createMutation = useMutation({
    mutationFn: () =>
      commentsApi.create(videoId, {
        text: content,
        timestamp: attachTimestamp ? Math.floor(currentTime) : undefined,
        parentId,
      }),
    onSuccess: () => {
      setContent("");
      onSuccess();
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    createMutation.mutate();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex gap-2">
        <Input
          placeholder={compact ? "Write a reply..." : "Add a comment..."}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className={compact ? "h-8 text-sm" : ""}
        />
        <Button
          type="submit"
          size={compact ? "sm" : "default"}
          disabled={!content.trim() || createMutation.isPending}
          className="shrink-0"
        >
          <Send className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Switch
            checked={attachTimestamp}
            onCheckedChange={setAttachTimestamp}
            className="scale-75"
          />
          <span className="text-xs text-muted-foreground">
            Comment at{" "}
            <span className="font-mono">
              {formatDuration(Math.floor(currentTime))}
            </span>
          </span>
        </div>

        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
