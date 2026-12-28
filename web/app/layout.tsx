"use client";

import React from "react";
import { Inter } from "next/font/google";
import { usePathname, useRouter } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { AuthProvider, useAuth } from "@/lib/auth";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { MobileNav } from "@/components/layout/MobileNav";
import { GlobalRecordingBar } from "@/components/recorder/GlobalRecordingBar";
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      retry: 1,
    },
  },
});

// Pages that don't require authentication
const PUBLIC_PATHS = ["/login", "/signup", "/share"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  // Where this page must send the visitor, if anywhere. The move itself
  // happens in an effect: navigating while rendering is a React error.
  let redirectTo: string | null = null;
  if (pathname !== "/desktop/open" && !isLoading && !isPublicPath(pathname)) {
    if (!user) redirectTo = "/login";
    else if (user.mustChangePassword && pathname !== "/change-password") {
      redirectTo = "/change-password";
    }
  }
  React.useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  // Desktop "Open video" landing: renders at once, so its effect strips the
  // code from the URL before the session check or any redirect
  if (pathname === "/desktop/open") {
    return <>{children}</>;
  }

  // Loading state
  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAFAFA]">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  // Public pages (login, share) — no sidebar, no auth required
  if (isPublicPath(pathname)) {
    return <>{children}</>;
  }

  // Not logged in on a protected page — redirect to login
  if (!user) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAFAFA]">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">
            Redirecting to login...
          </p>
        </div>
      </div>
    );
  }

  // Invited with a one-time password: nothing else until they choose their own
  if (user.mustChangePassword && pathname !== "/change-password") {
    return (
      <div className="flex h-screen items-center justify-center bg-[#FAFAFA]">
        <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
      </div>
    );
  }
  if (user.mustChangePassword) {
    return <main className="min-h-screen bg-[#FAFAFA] p-6">{children}</main>;
  }

  // Authenticated — show full layout with sidebar
  return (
    <div className="flex h-screen overflow-hidden">
      <div className="hidden md:block shrink-0">
        <Sidebar />
      </div>
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Mobile header */}
        <div className="flex items-center md:hidden px-4 h-14 border-b border-gray-100 bg-white">
          <MobileNav />
          <div className="ml-2 flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-500">
              <svg className="h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </div>
            <span className="text-lg font-bold tracking-tight">
              Screen<span className="text-violet-600">Dock</span>
            </span>
          </div>
        </div>
        {/* Desktop header */}
        <div className="hidden md:block shrink-0">
          <Header />
        </div>
        <main className="flex-1 overflow-auto bg-[#FAFAFA] p-6 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={inter.className}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <AuthenticatedLayout>{children}</AuthenticatedLayout>
            <GlobalRecordingBar />
            <Toaster
              position="bottom-right"
              richColors
              toastOptions={{
                className: "rounded-xl shadow-soft-lg",
              }}
            />
          </AuthProvider>
        </QueryClientProvider>
      </body>
    </html>
  );
}
