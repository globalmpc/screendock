"use client";

import React, { useState, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Upload, File } from "lucide-react";
import { videosApi } from "@/lib/api";
import { uploadVideo } from "@/lib/upload";
import { formatFileSize } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

export function VideoUploader() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const createVideoMutation = useMutation({
    mutationFn: (data: { title: string }) => videosApi.create(data),
  });

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      const file = files[0];
      if (file.type.startsWith("video/")) {
        setSelectedFile(file);
        if (!title) setTitle(file.name.replace(/\.[^/.]+$/, ""));
      } else {
        toast.error("Please select a video file");
      }
    }
  }, [title]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.type.startsWith("video/")) {
        setSelectedFile(file);
        if (!title) setTitle(file.name.replace(/\.[^/.]+$/, ""));
      } else {
        toast.error("Please select a video file");
      }
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || !title.trim()) return;

    setUploading(true);
    setProgress(0);

    try {
      const response = await createVideoMutation.mutateAsync({
        title: title.trim(),
      });
      const videoId = response.data.id;

      await uploadVideo(selectedFile, videoId, (percent) => {
        setProgress(percent);
      });

      toast.success("Video uploaded successfully!");
      router.push(`/videos/${videoId}`);
    } catch {
      toast.error("Upload failed. Please try again.");
      setUploading(false);
    }
  };

  if (uploading) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center">
        <div className="space-y-4">
          <File className="h-10 w-10 text-muted-foreground mx-auto" />
          <p className="font-medium">{selectedFile?.name}</p>
          <Progress value={progress} className="h-2 max-w-md mx-auto" />
          <p className="text-sm text-muted-foreground">{progress}% uploaded</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        className={cn(
          "rounded-lg border-2 border-dashed p-8 text-center transition-colors cursor-pointer",
          dragActive
            ? "border-primary bg-primary/5"
            : "border-muted-foreground/25 hover:border-primary/50",
        )}
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={handleFileSelect}
        />

        <Upload className="h-10 w-10 text-muted-foreground mx-auto mb-4" />

        {selectedFile ? (
          <div>
            <p className="font-medium">{selectedFile.name}</p>
            <p className="text-sm text-muted-foreground">
              {formatFileSize(selectedFile.size)}
            </p>
          </div>
        ) : (
          <div>
            <p className="font-medium">Drag video here or click to upload</p>
            <p className="text-sm text-muted-foreground mt-1">
              Supports MP4, WebM, MOV, AVI
            </p>
          </div>
        )}
      </div>

      {selectedFile && (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="upload-title">Title</Label>
            <Input
              id="upload-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Video title"
            />
          </div>
          <Button
            className="w-full bg-violet-600 hover:bg-violet-700 shadow-purple"
            onClick={handleUpload}
            disabled={!title.trim()}
          >
            Upload Video
          </Button>
        </div>
      )}
    </div>
  );
}
