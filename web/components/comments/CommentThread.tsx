"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import { MessageCircle, Trash2, Reply } from "lucide-react";
import { commentsApi, type Comment } from "@/lib/api";
import { getToken, useAuth } from "@/lib/auth";
import { formatRelativeTime, formatDuration } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { CommentInput } from "./CommentInput";

interface CommentThreadProps {
  videoId: string;
  currentTime?: number;
}

export function CommentThread({ videoId, currentTime = 0 }: CommentThreadProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [replyingTo, setReplyingTo] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["comments", videoId],
    queryFn: () => commentsApi.list(videoId),
  });

  const deleteMutation = useMutation({
    mutationFn: (commentId: string) => commentsApi.delete(videoId, commentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comments", videoId] });
      toast.success("Comment deleted");
    },
  });

  // Live updates: other people's comments appear without a reload. The
  // server only lets a viewer who may see the video into its room, so the
  // session goes along with the connection.
  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const token = getToken();
    const socket: Socket = io(`${apiUrl}/videos`, {
      transports: ["websocket"],
      auth: token ? { token } : {},
    });
    const refresh = () =>
      queryClient.invalidateQueries({ queryKey: ["comments", videoId] });

    // Also after a reconnect: rooms do not survive a dropped connection
    socket.on("connect", () => socket.emit("join-video", { videoId }));
    socket.on("comment-added", refresh);
    socket.on("comments-changed", refresh);

    return () => {
      socket.emit("leave-video", videoId);
      socket.disconnect();
    };
  }, [videoId, queryClient]);

  const handleCommentCreated = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["comments", videoId] });
    setReplyingTo(null);
  }, [queryClient, videoId]);

  const comments = data?.data || [];
  const topLevelComments = comments.filter((c) => !c.parentId);

  if (isLoading) {
    return (
      <div className="space-y-4 py-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="h-8 w-8 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="py-3">
      {/* Comment input */}
      <CommentInput
        videoId={videoId}
        currentTime={currentTime}
        onSuccess={handleCommentCreated}
      />

      {/* Comments list */}
      <ScrollArea className="h-[400px] mt-4">
        <div className="space-y-4 pr-4">
          {topLevelComments.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <MessageCircle className="h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">
                No comments yet. Be the first to comment!
              </p>
            </div>
          ) : (
            topLevelComments.map((comment) => (
              <CommentItem
                key={comment.id}
                comment={comment}
                videoId={videoId}
                currentUserId={user?.id || ""}
                replyingTo={replyingTo}
                currentTime={currentTime}
                onReply={setReplyingTo}
                onDelete={(id) => deleteMutation.mutate(id)}
                onCommentCreated={handleCommentCreated}
              />
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

interface CommentItemProps {
  comment: Comment;
  videoId: string;
  currentUserId: string;
  replyingTo: string | null;
  currentTime: number;
  onReply: (id: string | null) => void;
  onDelete: (id: string) => void;
  onCommentCreated: () => void;
}

function CommentItem({
  comment,
  videoId,
  currentUserId,
  replyingTo,
  currentTime,
  onReply,
  onDelete,
  onCommentCreated,
}: CommentItemProps) {
  const initials = comment.user?.name
    ? comment.user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  return (
    <div className="space-y-3">
      <div className="flex gap-3">
        <Avatar className="h-8 w-8 shrink-0">
          <AvatarImage src={comment.user?.avatar || comment.user?.avatarUrl || undefined} />
          <AvatarFallback className="text-xs">{initials}</AvatarFallback>
        </Avatar>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{comment.user?.name}</span>
            {comment.timestamp !== null && comment.timestamp !== undefined && (
              <button className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-mono text-primary hover:bg-primary/20">
                {formatDuration(comment.timestamp)}
              </button>
            )}
            <span className="text-xs text-muted-foreground">
              {formatRelativeTime(comment.createdAt)}
            </span>
          </div>

          <p className="mt-1 text-sm">{comment.text || comment.content}</p>

          <div className="mt-1 flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() =>
                onReply(replyingTo === comment.id ? null : comment.id)
              }
            >
              <Reply className="h-3 w-3 mr-1" />
              Reply
            </Button>
            {comment.userId === currentUserId && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-red-600 hover:text-red-700"
                onClick={() => onDelete(comment.id)}
              >
                <Trash2 className="h-3 w-3 mr-1" />
                Delete
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Reply input */}
      {replyingTo === comment.id && (
        <div className="ml-11">
          <CommentInput
            videoId={videoId}
            currentTime={currentTime}
            parentId={comment.id}
            onSuccess={onCommentCreated}
            onCancel={() => onReply(null)}
            compact
          />
        </div>
      )}

      {/* Nested replies */}
      {comment.replies && comment.replies.length > 0 && (
        <div className="ml-11 space-y-3 border-l-2 border-muted pl-3">
          {comment.replies.map((reply) => (
            <CommentItem
              key={reply.id}
              comment={reply}
              videoId={videoId}
              currentUserId={currentUserId}
              replyingTo={replyingTo}
              currentTime={currentTime}
              onReply={onReply}
              onDelete={onDelete}
              onCommentCreated={onCommentCreated}
            />
          ))}
        </div>
      )}
    </div>
  );
}
