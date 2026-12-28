import { MessageSquare } from "lucide-react";
import type { VideoComment } from "@/lib/api";
import { formatRelativeTime, formatDuration } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

interface CommentsTabProps {
  comments: VideoComment[];
}

export function CommentsTab({ comments }: CommentsTabProps) {
  if (comments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <MessageSquare className="h-8 w-8 text-gray-300 mb-2" />
        <p className="text-sm text-muted-foreground">No comments yet</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {comments.map((comment) => {
        const initials = comment.user?.name
          ? comment.user.name
              .split(" ")
              .map((part) => part[0])
              .join("")
              .toUpperCase()
              .slice(0, 2)
          : "U";
        return (
          <div key={comment.id} className="flex gap-3">
            <Avatar className="h-8 w-8 shrink-0">
              <AvatarFallback className="text-xs bg-gray-100">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">
                  {comment.user?.name}
                </span>
                {comment.timestamp != null && (
                  <span className="text-xs bg-violet-50 text-violet-600 px-1.5 py-0.5 rounded font-mono">
                    {formatDuration(comment.timestamp)}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {formatRelativeTime(comment.createdAt)}
                </span>
              </div>
              <p className="text-sm mt-0.5">{comment.text}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
