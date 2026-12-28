"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Menu,
  X,
  LayoutDashboard,
  Video,
  FolderOpen,
  Users,
  Shield,
  Settings,
  Plus,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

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
  { label: "Workspace", href: "/workspace", icon: Users },
  { label: "Admin", href: "/admin", icon: Shield, adminOnly: true },
  { label: "Settings", href: "/settings", icon: Settings },
];

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const { user, logout } = useAuth();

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

  return (
    <>
      <button
        className="flex h-9 w-9 items-center justify-center rounded-xl hover:bg-gray-100 transition-colors md:hidden"
        onClick={() => setOpen(true)}
      >
        <Menu className="h-5 w-5 text-gray-600" />
      </button>

      {/* Overlay */}
      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm md:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      {/* Drawer */}
      <div
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-[280px] gradient-sidebar shadow-2xl transition-transform duration-300 ease-in-out md:hidden",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        {/* Header */}
        <div className="flex h-16 items-center justify-between px-4">
          <Link
            href="/home"
            className="flex items-center gap-2.5"
            onClick={() => setOpen(false)}
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500 shadow-lg shadow-violet-500/25">
              <Video className="h-4 w-4 text-white" />
            </div>
            <span className="text-lg font-bold tracking-tight text-white">
              Screen<span className="text-violet-300">Dock</span>
            </span>
          </Link>
          <button
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 transition-colors"
            onClick={() => setOpen(false)}
          >
            <X className="h-5 w-5 text-indigo-200" />
          </button>
        </div>

        {/* New Recording Button */}
        <div className="px-3 mb-2">
          <Link
            href="/record"
            onClick={() => setOpen(false)}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-violet-500 text-sm font-semibold text-white shadow-lg shadow-violet-500/30 hover:bg-violet-400 transition-all duration-200"
          >
            <Plus className="h-4 w-4" />
            <span>New Recording</span>
          </Link>
        </div>

        {/* Nav items */}
        <nav className="flex-1 space-y-0.5 px-3 py-2">
          {filteredItems.map((item) => {
            const isActive =
              pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(item.href));
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200",
                  isActive
                    ? "bg-white text-[#1E1B4B] shadow-sm"
                    : "text-indigo-200 hover:bg-white/10 hover:text-white",
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Divider */}
        <div className="mx-3 border-t border-white/10" />

        {/* User section */}
        <div className="p-4 space-y-3">
          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10 ring-2 ring-white/20">
              <AvatarImage src={user?.avatar || undefined} />
              <AvatarFallback className="bg-violet-500 text-[11px] font-semibold text-white">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">
                {user?.name}
              </p>
              <p className="truncate text-[11px] text-indigo-300">
                {user?.email}
              </p>
            </div>
          </div>
          <button
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 py-2.5 text-sm font-medium text-indigo-200 hover:bg-white/10 hover:text-white transition-all duration-200"
            onClick={() => {
              setOpen(false);
              logout();
            }}
          >
            <LogOut className="h-4 w-4" />
            Log out
          </button>
        </div>
      </div>
    </>
  );
}
