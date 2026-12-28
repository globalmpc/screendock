"use client";

import { useVideosLibrary } from "../hooks/useVideosLibrary";
import { VideosHeader } from "./VideosHeader";
import { VideosFilters } from "./VideosFilters";
import { VideosContent } from "./VideosContent";

export function VideosLibrary() {
  const {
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
  } = useVideosLibrary();

  return (
    <div className="space-y-6 animate-fade-in">
      <VideosHeader total={total} />

      <VideosFilters
        search={search}
        onSearchChange={setSearch}
        sort={sort}
        onSortChange={setSort}
        folderId={folderId}
        onFolderChange={setFolderId}
        folders={folders}
        view={view}
        onViewChange={setView}
      />

      <VideosContent
        videos={videos}
        isLoading={isLoading}
        view={view}
        search={search}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onLoadMore={fetchNextPage}
      />
    </div>
  );
}
