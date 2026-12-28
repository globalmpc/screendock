"use client";

import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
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
import { GoogleDriveConnect } from "@/components/settings/GoogleDriveConnect";

interface StorageCardProps {
  s3Configured: boolean;
  googleConfigured: boolean;
  storagePreference: string;
  onStoragePreferenceChange: (value: string) => void;
}

export function StorageCard({
  s3Configured,
  googleConfigured,
  storagePreference,
  onStoragePreferenceChange,
}: StorageCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Storage</CardTitle>
        <CardDescription>
          Choose where your recordings are saved
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {googleConfigured && <GoogleDriveConnect />}

        {s3Configured && googleConfigured ? (
          <>
            <Separator />

            <div className="space-y-2">
              <Label>Storage Preference</Label>
              <p className="text-xs text-muted-foreground mb-2">
                Choose where new recordings are uploaded. Google Drive must be
                connected to use it as storage.
              </p>
              <Select
                value={storagePreference}
                onValueChange={onStoragePreferenceChange}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="s3">Cloud Storage (S3)</SelectItem>
                  <SelectItem value="drive">Google Drive</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {googleConfigured
              ? "Recordings on this server are saved to Google Drive."
              : s3Configured
                ? "Recordings on this server are saved to its cloud storage (S3)."
                : "No storage is set up on this server yet. Ask your admin to add Google Drive or S3."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
