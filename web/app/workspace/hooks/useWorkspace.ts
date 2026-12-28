"use client";

import { useQuery } from "@tanstack/react-query";
import { workspacesApi } from "@/lib/api";

export function useWorkspace() {
  const { data, isLoading } = useQuery({
    queryKey: ["workspace"],
    queryFn: () => workspacesApi.get(),
  });

  return {
    workspace: data?.data,
    isLoading,
  };
}
