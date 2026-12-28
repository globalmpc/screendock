"use client";

import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Check, Link2 } from "lucide-react";
import { ApiError, sharingApi } from "@/lib/api";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

interface ShareModalProps {
  videoId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShareModal({ videoId, open, onOpenChange }: ShareModalProps) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [password, setPassword] = useState("");
  // "Password Protected" was picked but no password is saved yet. Nothing is
  // sent to the server until there is one, so the video is never left locked
  // with no way in.
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);

  const { data } = useQuery({
    queryKey: ["share-settings", videoId],
    queryFn: () => sharingApi.getSettings(videoId),
    enabled: open,
  });

  const updateMutation = useMutation({
    mutationFn: (settings: { visibility: string; password?: string }) =>
      sharingApi.updateSettings(videoId, settings),
    onSuccess: () => {
      setIsChoosingPassword(false);
      setPassword("");
      queryClient.invalidateQueries({ queryKey: ["share-settings", videoId] });
      // Playback links are tied to the sharing setting: fetch fresh ones
      queryClient.invalidateQueries({ queryKey: ["video", videoId] });
      toast.success("Share settings updated");
    },
    onError: (error) => {
      toast.error(
        error instanceof ApiError && error.message
          ? error.message
          : "Failed to update share settings",
      );
    },
  });

  const settings = data?.data;
  const hasPassword = Boolean(settings?.password);
  const shownVisibility = isChoosingPassword
    ? "PASSWORD"
    : settings?.visibility || "PRIVATE";
  const MIN_PASSWORD_LENGTH = 4;
  const canSavePassword = password.trim().length >= MIN_PASSWORD_LENGTH;

  const changeVisibility = (value: string) => {
    if (value === "PASSWORD" && !hasPassword) {
      // Ask for the password first; save both together
      setIsChoosingPassword(true);
      return;
    }
    setIsChoosingPassword(false);
    updateMutation.mutate({ visibility: value });
  };

  const savePassword = () => {
    if (!canSavePassword) return;
    updateMutation.mutate({ visibility: "PASSWORD", password: password.trim() });
  };
  const shareUrl = settings?.shareId
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/share/${settings.shareId}`
    : "";

  const handleCopy = async () => {
    if (shareUrl) {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast.success("Link copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A half-chosen password is not kept for the next time
        if (!next) {
          setIsChoosingPassword(false);
          setPassword("");
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share Video</DialogTitle>
          <DialogDescription>
            Control who can access this video
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Copy link */}
          {shareUrl && (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input value={shareUrl} readOnly className="pl-9 text-sm" />
              </div>
              <Button variant="outline" size="icon" onClick={handleCopy}>
                {copied ? (
                  <Check className="h-4 w-4 text-green-600" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>
          )}

          <Separator />

          {/* Visibility */}
          <div className="space-y-2">
            <Label>Visibility</Label>
            <Select
              value={shownVisibility}
              onValueChange={changeVisibility}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PRIVATE">Private</SelectItem>
                <SelectItem value="WORKSPACE">Workspace</SelectItem>
                <SelectItem value="ANYONE_WITH_LINK">Anyone with Link</SelectItem>
                <SelectItem value="PASSWORD">Password Protected</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Password input */}
          {shownVisibility === "PASSWORD" && (
            <div className="space-y-2">
              <Label htmlFor="share-password">
                {hasPassword ? "Change password" : "Password"}
              </Label>
              <div className="flex gap-2">
                <Input
                  id="share-password"
                  type="text"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") savePassword();
                  }}
                  placeholder={
                    hasPassword ? "Enter a new password" : "Enter password"
                  }
                />
                <Button
                  variant="outline"
                  disabled={!canSavePassword || updateMutation.isPending}
                  onClick={savePassword}
                >
                  {hasPassword ? "Change" : "Set"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {isChoosingPassword
                  ? `Not protected yet. Set a password (at least ${MIN_PASSWORD_LENGTH} characters) to switch.`
                  : "A password is set. Viewers need it to watch."}
              </p>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
