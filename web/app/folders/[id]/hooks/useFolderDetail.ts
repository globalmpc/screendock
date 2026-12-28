"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { foldersApi } from "@/lib/api";

export function useFolderDetail(folderId: string) {
  const queryClient = useQueryClient();
  const [subfolderName, setSubfolderName] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const { data: foldersData } = useQuery({
    queryKey: ["folders"],
    queryFn: () => foldersApi.list(),
  });

  const { data: videosData, isLoading } = useQuery({
    queryKey: ["folder-videos", folderId],
    queryFn: () => foldersApi.getVideos(folderId),
    enabled: !!folderId,
  });

  const createMutation = useMutation({
    mutationFn: (name: string) =>
      foldersApi.create({ name, parentId: folderId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["folders"] });
      setIsCreateOpen(false);
      setSubfolderName("");
      toast.success("Folder created");
    },
    onError: () => {
      toast.error("Failed to create folder");
    },
  });

  const currentFolder = foldersData?.data?.find(
    (folder) => folder.id === folderId,
  );

  const submitCreate = () => {
    const trimmedName = subfolderName.trim();
    if (trimmedName) {
      createMutation.mutate(trimmedName);
    }
  };

  return {
    currentFolder,
    videos: videosData?.data || [],
    isLoading,
    isCreateOpen,
    setIsCreateOpen,
    subfolderName,
    setSubfolderName,
    submitCreate,
    isCreating: createMutation.isPending,
  };
}
