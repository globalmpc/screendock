"use client";

import { useQuery } from "@tanstack/react-query";
import { analyticsApi } from "@/lib/api";

export function useAdminStorage() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin-storage"],
    queryFn: () => analyticsApi.adminStorage(),
  });

  return {
    storage: data?.data,
    isLoading,
  };
}
