"use client";

import { useState } from "react";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { videosApi, foldersApi } from "@/lib/api";

export type VideosView = "grid" | "list";

const PAGE_SIZE = 30;

export function useVideosLibrary() {
  const [view, setView] = useState<VideosView>("grid");
  const [sort, setSort] = useState("newest");
  const [search, setSearch] = useState("");
  const [folderId, setFolderId] = useState<string>("all");

  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ["videos", sort, search, folderId],
    queryFn: ({ pageParam }) =>
      videosApi.list({
        page: pageParam,
        limit: PAGE_SIZE,
        sort,
        search: search || undefined,
        folderId: folderId === "all" ? undefined : folderId || undefined,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      const pagination = lastPage.pagination;
      if (!pagination) return undefined;
      return pagination.page < pagination.totalPages
        ? pagination.page + 1
        : undefined;
    },
  });

  const { data: foldersData } = useQuery({
    queryKey: ["folders"],
    queryFn: () => foldersApi.list(),
  });

  const videos = data?.pages.flatMap((page) => page.data) || [];
  const folders = foldersData?.data || [];
  const total = data?.pages[0]?.pagination?.total || 0;

  return {
    view,
    setView,
    sort,
    setSort,
    search,
    setSearch,
    folderId,
    setFolderId,
    videos,
    folders,
    total,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  };
}
