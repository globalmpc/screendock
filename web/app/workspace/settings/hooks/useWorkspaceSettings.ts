"use client";

import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, workspacesApi } from "@/lib/api";

export function useWorkspaceSettings() {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["workspace"],
    queryFn: () => workspacesApi.get(),
  });

  const workspace = data?.data;

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");

  useEffect(() => {
    if (workspace) {
      setName(workspace.name);
      setSlug(workspace.slug);
    }
  }, [workspace]);

  const updateMutation = useMutation({
    mutationFn: (payload: { id: string; name: string; slug: string }) =>
      workspacesApi.update(payload.id, { name: payload.name, slug: payload.slug }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspace"] });
      toast.success("Workspace settings updated");
    },
    onError: (error) => {
      // The server says why (not an admin, slug taken, …)
      toast.error(
        error instanceof ApiError && error.message
          ? error.message
          : "Failed to update workspace settings",
      );
    },
  });

  const handleSave = () => {
    if (!workspace) return;
    updateMutation.mutate({ id: workspace.id, name, slug });
  };

  const storagePercent = workspace
    ? Math.round((workspace.storageUsed / workspace.storageLimit) * 100)
    : 0;

  return {
    workspace,
    isLoading,
    name,
    setName,
    slug,
    setSlug,
    handleSave,
    isSaving: updateMutation.isPending,
    storagePercent,
  };
}
