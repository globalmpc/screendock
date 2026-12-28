"use client";

import React, { useState, useEffect, useCallback } from "react";
import { toast } from "sonner";
import { getToken } from "@/lib/auth";
import { Button } from "@/components/ui/button";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

// Fixed refusal codes from the server callback → user-facing copy
const DRIVE_ERROR_MESSAGES: Record<string, string> = {
  DRIVE_STATE_INVALID: "That Drive connection link is no longer valid. Try again.",
  DRIVE_ACCOUNT_MISMATCH: "Connect the Google account you sign in with.",
};

interface GoogleDriveStatus {
  connected: boolean;
  hasDriveFolder: boolean;
}

export function GoogleDriveConnect() {
  const [status, setStatus] = useState<GoogleDriveStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const token = getToken();
      if (!token) {
        setLoading(false);
        return;
      }

      const response = await fetch(`${API_BASE}/api/auth/google/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (response.ok) {
        const data = await response.json();
        setStatus(data.data);
      }
    } catch {
      // Status check failed silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  // Check URL params for OAuth callback result
  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const googleDriveResult = params.get("google_drive");

    if (googleDriveResult === "success") {
      toast.success("Google Drive connected successfully!");
      // Clean URL
      const url = new URL(window.location.href);
      url.searchParams.delete("google_drive");
      window.history.replaceState({}, "", url.toString());
      fetchStatus();
    } else if (googleDriveResult === "error") {
      const code = params.get("code");
      const message =
        (code && DRIVE_ERROR_MESSAGES[code]) ||
        params.get("message") ||
        "Failed to connect Google Drive";
      toast.error(message);
      const url = new URL(window.location.href);
      url.searchParams.delete("google_drive");
      url.searchParams.delete("message");
      url.searchParams.delete("code");
      window.history.replaceState({}, "", url.toString());
    }
  }, [fetchStatus]);

  const handleConnect = async () => {
    const token = getToken();
    if (!token) {
      toast.error("Please log in first");
      return;
    }

    // Open the popup first, inside the click, so the browser does not block it
    const width = 600;
    const height = 700;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;

    const popup = window.open(
      "about:blank",
      "google-drive-auth",
      `width=${width},height=${height},left=${left},top=${top},toolbar=no,menubar=no`
    );

    // The session goes in a header, never in the address
    try {
      const response = await fetch(`${API_BASE}/api/auth/google/connect-url`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json();
      const url: unknown = body?.data?.url;
      if (!response.ok || typeof url !== "string") {
        throw new Error(body?.error || "Could not start Google Drive connect");
      }
      if (popup) popup.location.href = url;
      else window.location.href = url;
    } catch (error) {
      popup?.close();
      toast.error(
        error instanceof Error ? error.message : "Could not start Google Drive connect"
      );
      return;
    }

    // Poll to check when popup closes (OAuth redirect will close it)
    if (popup) {
      const interval = setInterval(() => {
        if (popup.closed) {
          clearInterval(interval);
          // Re-fetch status after popup closes
          fetchStatus();
        }
      }, 500);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);

    try {
      const token = getToken();
      const response = await fetch(`${API_BASE}/api/auth/google/disconnect`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });

      if (response.ok) {
        setStatus({ connected: false, hasDriveFolder: false });
        toast.success("Google Drive disconnected");
      } else {
        toast.error("Failed to disconnect Google Drive");
      }
    } catch {
      toast.error("Failed to disconnect Google Drive");
    } finally {
      setDisconnecting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-3 py-2">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600" />
        <span className="text-sm text-muted-foreground">Checking Google Drive status...</span>
      </div>
    );
  }

  if (status?.connected) {
    return (
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-green-50">
            <svg className="h-5 w-5 text-green-600" fill="currentColor" viewBox="0 0 24 24">
              <path d="M7.71 3.5L1.15 15l3.43 5.99h6.85L7.71 3.5zm1.14 0L19.57 3.5l3.43 6L12.28 9.5 8.85 3.5zm10.72 0L12.28 9.5l3.43 6H22.85L19.43 9.5l1.14-6z" />
            </svg>
          </div>
          <div>
            <p className="text-sm font-medium text-green-700">Google Drive Connected</p>
            <p className="text-xs text-muted-foreground">
              Videos can be saved to your Google Drive
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleDisconnect}
          disabled={disconnecting}
          className="text-red-600 hover:text-red-700 hover:bg-red-50"
        >
          {disconnecting ? "Disconnecting..." : "Disconnect"}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100">
          <svg className="h-5 w-5 text-gray-500" fill="currentColor" viewBox="0 0 24 24">
            <path d="M7.71 3.5L1.15 15l3.43 5.99h6.85L7.71 3.5zm1.14 0L19.57 3.5l3.43 6L12.28 9.5 8.85 3.5zm10.72 0L12.28 9.5l3.43 6H22.85L19.43 9.5l1.14-6z" />
          </svg>
        </div>
        <div>
          <p className="text-sm font-medium">Google Drive</p>
          <p className="text-xs text-muted-foreground">
            Save recordings directly to your Google Drive
          </p>
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={handleConnect}>
        Connect
      </Button>
    </div>
  );
}
