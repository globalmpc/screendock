"use client";

import { ScrollText, ChevronLeft, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdminLogs } from "../hooks/useAdminLogs";
import { LogsFilters } from "./LogsFilters";
import { LogsTable } from "./LogsTable";

export function LogsView() {
  const {
    isAdmin,
    logs,
    pagination,
    isLoading,
    page,
    setPage,
    action,
    setAction,
    search,
    setSearch,
  } = useAdminLogs();

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <p className="text-lg font-semibold">Access denied</p>
        <p className="text-sm text-muted-foreground mt-1">
          Only admins can view activity logs
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-violet-600 mb-1">
          <ScrollText className="h-3.5 w-3.5" />
          Activity Logs
        </div>
        <h1 className="text-2xl font-bold tracking-tight">User Activity</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Every sign-in, recording, upload, and view across the workspace
        </p>
      </div>

      <LogsFilters
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        action={action}
        onActionChange={(value) => {
          setAction(value);
          setPage(1);
        }}
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <LogsTable logs={logs} />
      )}

      {pagination && pagination.totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {pagination.page} of {pagination.totalPages} —{" "}
            {pagination.total} entries
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setPage(page + 1)}
              disabled={page >= pagination.totalPages}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-40 transition-colors"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
