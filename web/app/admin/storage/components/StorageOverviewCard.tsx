import type { AdminStorage } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface StorageOverviewCardProps {
  storage?: AdminStorage;
}

export function StorageOverviewCard({ storage }: StorageOverviewCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Total Storage Usage</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex justify-between text-sm">
          <span className="font-medium">{storage?.formatted || "0 B"}</span>
          <span className="text-muted-foreground">
            {storage?.byUser?.length || 0} users with videos
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
