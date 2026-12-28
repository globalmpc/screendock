"use client";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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

interface RecordingDefaultsCardProps {
  defaultRecordingMode: string;
  onDefaultRecordingModeChange: (value: string) => void;
  defaultCameraEnabled: boolean;
  onDefaultCameraEnabledChange: (value: boolean) => void;
  onSaveRecording: () => void;
}

export function RecordingDefaultsCard({
  defaultRecordingMode,
  onDefaultRecordingModeChange,
  defaultCameraEnabled,
  onDefaultCameraEnabledChange,
  onSaveRecording,
}: RecordingDefaultsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recording Defaults</CardTitle>
        <CardDescription>
          Default settings when you start a new recording
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label>Default Recording Mode</Label>
          <Select
            value={defaultRecordingMode}
            onValueChange={onDefaultRecordingModeChange}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="screen">Screen</SelectItem>
              <SelectItem value="window">Application Window</SelectItem>
              <SelectItem value="tab">Browser Tab</SelectItem>
              <SelectItem value="camera">Camera Only</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center justify-between">
          <div>
            <Label>Camera Overlay</Label>
            <p className="text-sm text-muted-foreground">
              Enable camera overlay by default
            </p>
          </div>
          <Switch
            checked={defaultCameraEnabled}
            onCheckedChange={onDefaultCameraEnabledChange}
          />
        </div>

        <div className="flex justify-end">
          <Button onClick={onSaveRecording}>Save Recording Defaults</Button>
        </div>
      </CardContent>
    </Card>
  );
}
