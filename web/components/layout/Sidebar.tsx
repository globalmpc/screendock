"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Video,
  FolderOpen,
  Users,
  Shield,
  Settings,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface NavItem {
  label: string;
  href: string;
  icon: React.ElementType;
  adminOnly?: boolean;
}

const navItems: NavItem[] = [
  { label: "Home", href: "/home", icon: LayoutDashboard },
  { label: "My Videos", href: "/videos", icon: Video },
  { label: "Folders", href: "/folders", icon: FolderOpen },
  { label: "Workspace", href: "/workspace", icon: Users, adminOnly: true },
  { label: "Admin", href: "/admin", icon: Shield, adminOnly: true },
];

export function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const { user } = useAuth();

  const filteredItems = navItems.filter(
    (item) => !item.adminOnly || user?.role === "ADMIN",
  );

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  const isSettingsActive = pathname === "/settings";

  return (
    <TooltipProvider delayDuration={0}>
      <aside
        className={cn(
          "flex h-screen flex-col gradient-sidebar transition-all duration-300 ease-in-out",
          collapsed ? "w-[72px]" : "w-[250px]",
        )}
      >
        {/* Logo */}
        <div className="flex h-16 items-center px-4">
          <Link href="/home" className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500 shadow-lg shadow-violet-500/25">
              <Video className="h-4.5 w-4.5 text-white" />
            </div>
            {!collapsed && (
              <span className="text-lg font-bold tracking-tight text-white">
                Screen<span className="text-violet-300">Dock</span>
              </span>
            )}
          </Link>
        </div>

        {/* New Recording Button — hidden for VIEWER role */}
        {user?.role !== "VIEWER" && <div className="px-3 mb-2">
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/record"
                  className="flex h-10 w-full items-center justify-center rounded-xl bg-violet-500 text-white shadow-lg shadow-violet-500/30 hover:bg-violet-400 transition-all duration-200 hover:shadow-violet-500/40"
                >
                  <Plus className="h-5 w-5" />
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">New Recording</TooltipContent>
            </Tooltip>
          ) : (
            <Link
              href="/record"
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-violet-500 text-sm font-semibold text-white shadow-lg shadow-violet-500/30 hover:bg-violet-400 transition-all duration-200 hover:shadow-violet-500/40"
            >
              <Plus className="h-4 w-4" />
              <span>New Recording</span>
            </Link>
          )}
        </div>}

        {/* Navigation */}
        <nav className="flex-1 space-y-0.5 px-3 py-2">
          {filteredItems.map((item) => {
            const isActive =
              item.href === "/home"
                ? pathname === "/home"
                : pathname === item.href || pathname.startsWith(item.href + "/");
            const Icon = item.icon;

            const linkContent = (
              <Link
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                  isActive
                    ? "bg-white text-[#1E1B4B] shadow-sm"
                    : "text-indigo-200 hover:bg-white/10 hover:text-white",
                  collapsed && "justify-center px-2",
                )}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </Link>
            );

            if (collapsed) {
              return (
                <Tooltip key={item.href}>
                  <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
                  <TooltipContent side="right" className="font-medium">
                    {item.label}
                  </TooltipContent>
                </Tooltip>
              );
            }

            return <React.Fragment key={item.href}>{linkContent}</React.Fragment>;
          })}
        </nav>

        {/* Bottom section */}
        <div className="px-3 pb-3 space-y-1">
          {/* Settings */}
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/settings"
                  className={cn(
                    "flex items-center justify-center rounded-xl px-2 py-2.5 text-sm font-medium transition-all duration-200",
                    isSettingsActive
                      ? "bg-white text-[#1E1B4B] shadow-sm"
                      : "text-indigo-200 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <Settings className="h-[18px] w-[18px]" />
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right" className="font-medium">
                Settings
              </TooltipContent>
            </Tooltip>
          ) : (
            <Link
              href="/settings"
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                isSettingsActive
                  ? "bg-white text-[#1E1B4B] shadow-sm"
                  : "text-indigo-200 hover:bg-white/10 hover:text-white",
              )}
            >
              <Settings className="h-[18px] w-[18px]" />
              <span>Settings</span>
            </Link>
          )}

          {/* Divider */}
          <div className="my-2 border-t border-white/10" />

          {/* User */}
          <div
            className={cn(
              "flex items-center gap-3 rounded-xl px-3 py-2",
              collapsed && "justify-center px-2",
            )}
          >
            <Avatar className="h-8 w-8 shrink-0 ring-2 ring-white/20">
              <AvatarImage src={user?.avatar || undefined} />
              <AvatarFallback className="bg-violet-500 text-[11px] font-semibold text-white">
                {initials}
              </AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">
                  {user?.name}
                </p>
                <p className="truncate text-[11px] text-indigo-300">
                  {user?.email}
                </p>
              </div>
            )}
          </div>

          {/* Collapse toggle */}
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="flex w-full items-center justify-center rounded-xl py-2 text-indigo-300 hover:bg-white/10 hover:text-white transition-all duration-200"
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>
      </aside>
    </TooltipProvider>
  );
}
