"use client";

import React, { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Check, X } from "lucide-react";
import type { Video, Transcript, AiSummary } from "@/lib/api";
import { videosApi } from "@/lib/api";
import { formatDate, formatDuration, formatNumber, formatFileSize } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";

interface VideoDetailsProps {
  video: Video & { transcript?: Transcript; aiSummary?: AiSummary };
  editable: boolean;
  onUpdate: () => void;
}

export function VideoDetails({ video, editable, onUpdate }: VideoDetailsProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingDesc, setEditingDesc] = useState(false);
  const [title, setTitle] = useState(video.title);
  const [description, setDescription] = useState(video.description || "");

  const updateMutation = useMutation({
    mutationFn: (data: { title?: string; description?: string }) =>
      videosApi.update(video.id, data),
    onSuccess: () => {
      toast.success("Video updated");
      onUpdate();
    },
    onError: () => {
      toast.error("Failed to update video");
    },
  });

  const handleSaveTitle = () => {
    if (title.trim() && title !== video.title) {
      updateMutation.mutate({ title: title.trim() });
    }
    setEditingTitle(false);
  };

  const handleSaveDescription = () => {
    if (description !== (video.description || "")) {
      updateMutation.mutate({ description });
    }
    setEditingDesc(false);
  };

  return (
    <div className="space-y-4 py-4">
      {/* Title */}
      <div>
        <label className="text-xs font-medium text-muted-foreground">
          Title
        </label>
        {editingTitle ? (
          <div className="mt-1 flex items-center gap-2">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-8"
            />
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={handleSaveTitle}>
              <Check className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => {
                setTitle(video.title);
                setEditingTitle(false);
              }}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="mt-1 flex items-center gap-2">
            <p className="text-sm font-medium">{video.title}</p>
            {editable && (
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                onClick={() => setEditingTitle(true)}
              >
                <Pencil className="h-3 w-3" />
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Description */}
      <div>
        <label className="text-xs font-medium text-muted-foreground">
          Description
        </label>
        {editingDesc ? (
          <div className="mt-1 space-y-2">
            <textarea
              className="w-full rounded-md border bg-background p-2 text-sm min-h-[80px] focus:outline-none focus:ring-2 focus:ring-ring"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={handleSaveDescription}>
                Save
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDescription(video.description || "");
                  setEditingDesc(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-1 flex items-start gap-2">
            <p className="text-sm text-muted-foreground">
              {video.description || "No description"}
            </p>
            {editable && (
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 shrink-0"
                onClick={() => setEditingDesc(true)}
              >
                <Pencil className="h-3 w-3" />
              </Button>
            )}
          </div>
        )}
      </div>

      <Separator />

      {/* Metadata */}
      <div className="space-y-3">
        <DetailRow label="Created" value={formatDate(video.createdAt)} />
        {video.duration && (
          <DetailRow label="Duration" value={formatDuration(video.duration)} />
        )}
        <DetailRow label="Views" value={formatNumber(video.viewCount)} />
        {video.fileSize && (
          <DetailRow label="File Size" value={formatFileSize(Number(video.fileSize))} />
        )}
        {video.resolution && (
          <DetailRow
            label="Resolution"
            value={video.resolution}
          />
        )}
        {video.mimeType && (
          <DetailRow label="Format" value={video.mimeType} />
        )}
        <DetailRow label="Status" value={video.status} />
      </div>

      {/* AI Summary */}
      {video.aiSummary && (
        <>
          <Separator />
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              AI Summary
            </label>
            <p className="mt-1 text-sm">{video.aiSummary.summary}</p>
          </div>

          {video.aiSummary.keyPoints.length > 0 && (
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                Key Points
              </label>
              <ul className="mt-1 space-y-1">
                {video.aiSummary.keyPoints.map((point, i) => (
                  <li key={i} className="text-sm flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary shrink-0" />
                    {point}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}
