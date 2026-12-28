"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Bell, LogOut, User, Settings, MessageSquare } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { videosApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const pageTitles: Record<string, string> = {
  "/": "Home",
  "/videos": "My Videos",
  "/record": "Record",
  "/folders": "Folders",
  "/workspace": "Workspace",
  "/settings": "Settings",
  "/admin": "Admin",
};

export function Header() {
  const { user, logout } = useAuth();
  const pathname = usePathname();

  // Fetch recent videos to extract comments as notifications
  const { data: videosData } = useQuery({
    queryKey: ["videos", "recent-notifications"],
    queryFn: () => videosApi.list({ limit: 20, sort: "newest" }),
  });

  // Collect recent comments from user's videos as notifications
  const notifications = React.useMemo(() => {
    const videos = videosData?.data || [];
    const allComments: Array<{
      id: string;
      content: string;
      videoTitle: string;
      videoId: string;
      userName: string;
      createdAt: string;
    }> = [];

    for (const video of videos) {
      if (video.comments) {
        for (const comment of video.comments) {
          // Skip user's own comments
          if (comment.userId !== user?.id) {
            allComments.push({
              id: comment.id,
              content: comment.text || "",
              videoTitle: video.title,
              videoId: video.id,
              userName: comment.user?.name || "Someone",
              createdAt: comment.createdAt || video.createdAt,
            });
          }
        }
      }
    }

    // Sort by date descending, take top 5
    return allComments
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5);
  }, [videosData, user?.id]);

  const notificationCount = notifications.length;

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  const pageTitle = pageTitles[pathname] || "";

  return (
    <header className="flex h-16 items-center gap-4 border-b border-gray-100 bg-white/80 backdrop-blur-sm px-8">
      {/* Page title / breadcrumb */}
      <div className="flex items-center gap-2">
        {pageTitle && (
          <h2 className="text-sm font-semibold text-foreground">{pageTitle}</h2>
        )}
      </div>

      {/* Search */}
      <div className="relative flex-1 max-w-lg mx-auto">
        <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search videos, folders, people..."
          className="w-full h-10 rounded-full border border-gray-200 bg-gray-50/80 pl-11 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-violet-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all duration-200"
        />
      </div>

      <div className="flex items-center gap-2 ml-auto">
        {/* Notifications */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="relative h-9 w-9 rounded-full hover:bg-gray-100"
            >
              <Bell className="h-[18px] w-[18px] text-gray-500" />
              {notificationCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-violet-600 text-[9px] font-bold text-white ring-2 ring-white">
                  {notificationCount}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-80 rounded-xl shadow-soft-lg p-1" align="end" forceMount>
            <DropdownMenuLabel className="px-3 py-2.5">
              <span className="text-sm font-semibold">Notifications</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 px-4">
                <Bell className="h-8 w-8 text-gray-300 mb-2" />
                <p className="text-sm font-medium text-muted-foreground">
                  No new notifications
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Comments on your videos will appear here
                </p>
              </div>
            ) : (
              notifications.map((notification) => (
                <DropdownMenuItem key={notification.id} asChild className="rounded-lg px-3 py-2.5 cursor-pointer">
                  <Link href={`/videos/${notification.videoId}`} className="flex items-start gap-2.5">
                    <MessageSquare className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground truncate">
                        {notification.userName} commented
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        on &ldquo;{notification.videoTitle}&rdquo;
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                        {notification.content}
                      </p>
                    </div>
                  </Link>
                </DropdownMenuItem>
              ))
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* User Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-3 hover:bg-gray-100 transition-colors duration-200">
              <Avatar className="h-8 w-8 ring-2 ring-gray-100">
                <AvatarImage src={user?.avatar || undefined} />
                <AvatarFallback className="bg-violet-100 text-[11px] font-semibold text-violet-700">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <span className="hidden sm:block text-sm font-medium text-gray-700">
                {user?.name?.split(" ")[0]}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60 rounded-xl shadow-soft-lg p-1" align="end" forceMount>
            <DropdownMenuLabel className="font-normal px-3 py-2.5">
              <div className="flex flex-col space-y-1">
                <p className="text-sm font-semibold leading-none">{user?.name}</p>
                <p className="text-xs leading-none text-muted-foreground">
                  {user?.email}
                </p>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="rounded-lg px-3 py-2 cursor-pointer">
              <Link href="/settings">
                <User className="mr-2.5 h-4 w-4 text-gray-400" />
                Profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="rounded-lg px-3 py-2 cursor-pointer">
              <Link href="/settings">
                <Settings className="mr-2.5 h-4 w-4 text-gray-400" />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="rounded-lg px-3 py-2 cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50"
              onClick={logout}
            >
              <LogOut className="mr-2.5 h-4 w-4" />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
