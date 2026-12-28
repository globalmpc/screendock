import type { Workspace } from "@/lib/api";
import { formatFileSize } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

interface StorageSettingsCardProps {
  workspace?: Workspace;
  storagePercent: number;
}

export function StorageSettingsCard({
  workspace,
  storagePercent,
}: StorageSettingsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Storage</CardTitle>
        <CardDescription>Workspace storage usage</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span>{formatFileSize(workspace?.storageUsed || 0)} used</span>
            <span className="text-muted-foreground">
              {formatFileSize(workspace?.storageLimit || 0)} total
            </span>
          </div>
          <Progress value={storagePercent} className="h-2" />
        </div>
      </CardContent>
    </Card>
  );
}
