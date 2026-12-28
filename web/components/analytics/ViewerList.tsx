"use client";

import React from "react";
import type { User } from "@/lib/api";
import { formatDuration, formatRelativeTime } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface Viewer {
  user: User;
  watchedSeconds: number;
  completionRate: number;
  lastWatched: string;
}

interface ViewerListProps {
  viewers: Viewer[];
}

export function ViewerList({ viewers }: ViewerListProps) {
  if (!viewers || viewers.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-4">
        No viewers yet
      </p>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Viewer</TableHead>
          <TableHead>Watched</TableHead>
          <TableHead className="w-[140px]">Completion</TableHead>
          <TableHead>Last Watched</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {viewers.map((viewer, i) => {
          const initials = viewer.user.name
            .split(" ")
            .map((n) => n[0])
            .join("")
            .toUpperCase()
            .slice(0, 2);
          const completionPercent = Math.round(viewer.completionRate * 100);

          return (
            <TableRow key={i}>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Avatar className="h-7 w-7">
                    <AvatarImage src={viewer.user.avatar || undefined} />
                    <AvatarFallback className="text-xs">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-sm">{viewer.user.name}</span>
                </div>
              </TableCell>
              <TableCell className="text-sm">
                {formatDuration(viewer.watchedSeconds)}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Progress value={completionPercent} className="h-2 flex-1" />
                  <span className="text-xs text-muted-foreground w-10 text-right">
                    {completionPercent}%
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {formatRelativeTime(viewer.lastWatched)}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
