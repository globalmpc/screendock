"use client";

import { Search, LayoutGrid, List } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Folder } from "@/lib/api";
import type { VideosView } from "../hooks/useVideosLibrary";

interface VideosFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  sort: string;
  onSortChange: (value: string) => void;
  folderId: string;
  onFolderChange: (value: string) => void;
  folders: Folder[];
  view: VideosView;
  onViewChange: (value: VideosView) => void;
}

export function VideosFilters({
  search,
  onSearchChange,
  sort,
  onSortChange,
  folderId,
  onFolderChange,
  folders,
  view,
  onViewChange,
}: VideosFiltersProps) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center rounded-2xl border border-gray-100 bg-white p-4 shadow-soft">
      <div className="relative flex-1 max-w-sm">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search videos..."
          className="w-full h-10 rounded-xl border border-gray-200 bg-gray-50/80 pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-violet-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all duration-200"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>

      <Select value={sort} onValueChange={onSortChange}>
        <SelectTrigger className="w-[160px] rounded-xl border-gray-200 h-10">
          <SelectValue placeholder="Sort by" />
        </SelectTrigger>
        <SelectContent className="rounded-xl">
          <SelectItem value="newest">Newest first</SelectItem>
          <SelectItem value="oldest">Oldest first</SelectItem>
          <SelectItem value="most_viewed">Most viewed</SelectItem>
          <SelectItem value="longest">Longest</SelectItem>
        </SelectContent>
      </Select>

      <Select value={folderId} onValueChange={onFolderChange}>
        <SelectTrigger className="w-[160px] rounded-xl border-gray-200 h-10">
          <SelectValue placeholder="All folders" />
        </SelectTrigger>
        <SelectContent className="rounded-xl">
          <SelectItem value="all">All folders</SelectItem>
          {folders.map((folder) => (
            <SelectItem key={folder.id} value={folder.id}>
              {folder.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex gap-1 ml-auto rounded-xl bg-gray-100 p-1">
        <button
          onClick={() => onViewChange("grid")}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-200 ${
            view === "grid"
              ? "bg-white text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
        </button>
        <button
          onClick={() => onViewChange("list")}
          className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-200 ${
            view === "list"
              ? "bg-white text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <List className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
