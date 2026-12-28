"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { adminApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export const LOG_ACTIONS = [
  "auth.login",
  "auth.login_failed",
  "auth.register",
  "video.create",
  "video.upload_complete",
  "video.delete",
  "video.shared_view",
] as const;

export function useAdminLogs() {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [search, setSearch] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["admin-logs", page, action, search],
    queryFn: () =>
      adminApi.listLogs({
        page,
        limit: 50,
        action: action || undefined,
        search: search || undefined,
      }),
    enabled: user?.role === "ADMIN",
  });

  return {
    isAdmin: user?.role === "ADMIN",
    logs: data?.data?.logs || [],
    pagination: data?.data?.pagination,
    isLoading,
    page,
    setPage,
    action,
    setAction,
    search,
    setSearch,
  };
}
