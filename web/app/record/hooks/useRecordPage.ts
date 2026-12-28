"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { checkDriveStatus } from "@/lib/driveUpload";

export function useRecordPage() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const folderId = searchParams?.get("folderId") || undefined;
  const isViewer = user?.role === "VIEWER";
  // True on a Drive-only server while this user has no Drive connected
  const [needsDrive, setNeedsDrive] = useState(false);

  useEffect(() => {
    if (!user || isViewer) return;
    let cancelled = false;
    checkDriveStatus().then((status) => {
      if (cancelled) return;
      setNeedsDrive(
        status.googleConfigured && !status.s3Configured && !status.connected,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [user, isViewer]);

  return { isViewer, folderId, needsDrive };
}
