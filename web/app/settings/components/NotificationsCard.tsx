"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

interface NotificationsCardProps {
  emailNotifications: boolean;
  onEmailNotificationsChange: (value: boolean) => void;
  commentNotifications: boolean;
  onCommentNotificationsChange: (value: boolean) => void;
  viewNotifications: boolean;
  onViewNotificationsChange: (value: boolean) => void;
  onSaveNotifications: () => void;
}

export function NotificationsCard({
  emailNotifications,
  onEmailNotificationsChange,
  commentNotifications,
  onCommentNotificationsChange,
  viewNotifications,
  onViewNotificationsChange,
  onSaveNotifications,
}: NotificationsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Notifications</CardTitle>
        <CardDescription>
          Configure how you receive notifications
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <Label>Email Notifications</Label>
            <p className="text-sm text-muted-foreground">
              Receive email notifications
            </p>
          </div>
          <Switch
            checked={emailNotifications}
            onCheckedChange={onEmailNotificationsChange}
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between">
          <div>
            <Label>Comment Notifications</Label>
            <p className="text-sm text-muted-foreground">
              Get notified when someone comments on your video
            </p>
          </div>
          <Switch
            checked={commentNotifications}
            onCheckedChange={onCommentNotificationsChange}
          />
        </div>

        <Separator />

        <div className="flex items-center justify-between">
          <div>
            <Label>View Notifications</Label>
            <p className="text-sm text-muted-foreground">
              Get notified when someone views your video
            </p>
          </div>
          <Switch
            checked={viewNotifications}
            onCheckedChange={onViewNotificationsChange}
          />
        </div>

        <div className="flex justify-end">
          <Button onClick={onSaveNotifications}>Save Notifications</Button>
        </div>
      </CardContent>
    </Card>
  );
}
