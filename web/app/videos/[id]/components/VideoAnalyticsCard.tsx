"use client";

import { BarChart2 } from "lucide-react";
import { formatDuration, formatNumber } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { VideoAnalytics } from "@/lib/api";

interface VideoAnalyticsCardProps {
  analytics: VideoAnalytics;
}

export function VideoAnalyticsCard({ analytics }: VideoAnalyticsCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <BarChart2 className="h-4 w-4" />
          Viewer Analytics
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 mb-4">
          <div>
            <p className="text-2xl font-bold">{formatNumber(analytics.totalViews)}</p>
            <p className="text-xs text-muted-foreground">Total views</p>
          </div>
          <div>
            <p className="text-2xl font-bold">{formatNumber(analytics.uniqueViewers)}</p>
            <p className="text-xs text-muted-foreground">Unique viewers</p>
          </div>
          <div>
            <p className="text-2xl font-bold">
              {formatDuration(analytics.avgWatchedSeconds)}
            </p>
            <p className="text-xs text-muted-foreground">Avg watch time</p>
          </div>
          <div>
            <p className="text-2xl font-bold">
              {Math.round((analytics.avgCompletionRate || 0) * 100)}%
            </p>
            <p className="text-xs text-muted-foreground">Completion rate</p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
