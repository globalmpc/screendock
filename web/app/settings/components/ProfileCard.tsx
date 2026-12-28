"use client";

import React, { RefObject } from "react";
import type { User } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

interface ProfileCardProps {
  user: User | null;
  name: string;
  onNameChange: (value: string) => void;
  avatarPreview: string | null;
  initials: string;
  savingProfile: boolean;
  fileInputRef: RefObject<HTMLInputElement>;
  onAvatarChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onSelectAvatar: () => void;
  onSaveProfile: () => void;
  // Uploaded profile pictures are kept in S3
  avatarUploadAvailable: boolean;
}

export function ProfileCard({
  user,
  name,
  onNameChange,
  avatarPreview,
  initials,
  savingProfile,
  fileInputRef,
  onAvatarChange,
  onSelectAvatar,
  onSaveProfile,
  avatarUploadAvailable,
}: ProfileCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your personal information</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-4">
          <Avatar className="h-16 w-16">
            <AvatarImage src={avatarPreview || user?.avatar || undefined} />
            <AvatarFallback className="text-lg">{initials}</AvatarFallback>
          </Avatar>
          {avatarUploadAvailable ? (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={onAvatarChange}
              />
              <Button variant="outline" size="sm" onClick={onSelectAvatar}>
                Change Avatar
              </Button>
              <p className="mt-1 text-xs text-muted-foreground">
                JPG, PNG, GIF or WebP. Max 2MB.
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Uploading a profile picture needs S3 storage, which is not set
              up on this server.
            </p>
          )}
        </div>

        <Separator />

        <div className="space-y-2">
          <Label htmlFor="settings-name">Name</Label>
          <Input
            id="settings-name"
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="settings-email">Email</Label>
          <Input
            id="settings-email"
            type="email"
            value={user?.email || ""}
            disabled
            className="bg-gray-50 text-muted-foreground cursor-not-allowed"
          />
          <p className="text-xs text-muted-foreground">
            Email cannot be changed
          </p>
        </div>

        <div className="flex justify-end">
          <Button onClick={onSaveProfile} disabled={savingProfile}>
            {savingProfile ? "Saving..." : "Save Profile"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
