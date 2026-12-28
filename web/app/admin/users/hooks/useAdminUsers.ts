"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { adminApi } from "@/lib/api";

interface UpdateUserVariables {
  userId: string;
  data: { role?: string; disabled?: boolean };
}

export function useAdminUsers() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading } = useQuery({
    queryKey: ["admin-users", search, page],
    queryFn: () =>
      adminApi.listUsers({ page, limit: 20, search: search || undefined }),
  });

  const updateUserMutation = useMutation({
    mutationFn: ({ userId, data }: UpdateUserVariables) =>
      adminApi.updateUser(userId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      toast.success("User updated");
    },
    onError: () => {
      toast.error("Failed to update user");
    },
  });

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const goToPreviousPage = () => setPage((current) => current - 1);
  const goToNextPage = () => setPage((current) => current + 1);

  const updateUserRole = (userId: string, role: string) => {
    updateUserMutation.mutate({ userId, data: { role } });
  };

  return {
    users: data?.data?.users || [],
    pagination: data?.data?.pagination,
    isLoading,
    search,
    page,
    handleSearchChange,
    goToPreviousPage,
    goToNextPage,
    updateUserRole,
  };
}
