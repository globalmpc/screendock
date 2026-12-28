"use client";

import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DefaultVisibility } from "@/lib/api";

interface SharingCardProps {
  defaultVisibility: DefaultVisibility;
  saving: boolean;
  onDefaultVisibilityChange: (value: DefaultVisibility) => void;
}

const HINTS: Record<DefaultVisibility, string> = {
  ANYONE_WITH_LINK:
    "Anyone who has the link can watch, without signing in.",
  WORKSPACE: "Only people signed in to your workspace can watch.",
  PRIVATE: "Only you can watch, until you share the video yourself.",
};

export function SharingCard({
  defaultVisibility,
  saving,
  onDefaultVisibilityChange,
}: SharingCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sharing</CardTitle>
        <CardDescription>
          Who can watch a video you have just recorded
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="default-visibility">New videos are open to</Label>
        <Select
          value={defaultVisibility}
          disabled={saving}
          onValueChange={(value) =>
            onDefaultVisibilityChange(value as DefaultVisibility)
          }
        >
          <SelectTrigger id="default-visibility">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ANYONE_WITH_LINK">Anyone with the link</SelectItem>
            <SelectItem value="WORKSPACE">My workspace only</SelectItem>
            <SelectItem value="PRIVATE">Only me</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">
          {HINTS[defaultVisibility]}
        </p>
        <p className="text-xs text-muted-foreground">
          This is for videos you record from now on. Videos you already have
          stay as they are, and you can change any one video in Share.
        </p>
      </CardContent>
    </Card>
  );
}
