"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { foldersApi } from "@/lib/api";

export function useFolders() {
  const queryClient = useQueryClient();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [folderName, setFolderName] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["folders"],
    queryFn: () => foldersApi.list(),
  });

  const createMutation = useMutation({
    mutationFn: (name: string) => foldersApi.create({ name }),
    onSuccess: () => {
      toast.success("Folder created");
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      setIsCreateOpen(false);
      setFolderName("");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create folder");
    },
  });

  const openCreate = () => setIsCreateOpen(true);
  const closeCreate = () => setIsCreateOpen(false);

  const submitCreate = () => {
    const trimmedName = folderName.trim();
    if (trimmedName) {
      createMutation.mutate(trimmedName);
    }
  };

  return {
    folders: data?.data || [],
    isLoading,
    isCreateOpen,
    openCreate,
    closeCreate,
    folderName,
    setFolderName,
    submitCreate,
    isCreating: createMutation.isPending,
  };
}
