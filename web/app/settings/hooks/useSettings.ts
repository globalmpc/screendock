"use client";

import React, { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useAuth, getToken } from "@/lib/auth";
import { checkDriveStatus } from "@/lib/driveUpload";
import { authApi, type DefaultVisibility } from "@/lib/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const STORAGE_PREFERENCE_KEY = "screendock_storage_preference";

export function useSettings() {
  const { user, refreshUser } = useAuth();

  const [name, setName] = useState("");
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [commentNotifications, setCommentNotifications] = useState(true);
  const [viewNotifications, setViewNotifications] = useState(false);
  const [defaultRecordingMode, setDefaultRecordingMode] = useState("screen");
  const [defaultCameraEnabled, setDefaultCameraEnabled] = useState(true);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  // Shown as the server default until the person's own setting has loaded
  const [defaultVisibility, setDefaultVisibility] =
    useState<DefaultVisibility>("ANYONE_WITH_LINK");
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [storagePreference, setStoragePreference] = useState("drive");
  // Assumed until the server answers, so nothing flashes on an S3 server
  const [s3Configured, setS3Configured] = useState(true);
  const [googleConfigured, setGoogleConfigured] = useState(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user) {
      setName(user.name);
      if (user.defaultVisibility) setDefaultVisibility(user.defaultVisibility);
    }
  }, [user]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setStoragePreference(
        localStorage.getItem(STORAGE_PREFERENCE_KEY) || "drive",
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    checkDriveStatus().then((status) => {
      if (cancelled) return;
      setS3Configured(status.s3Configured);
      setGoogleConfigured(status.googleConfigured);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((part) => part[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  const handleAvatarChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Image must be under 2MB");
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setAvatarPreview(previewUrl);

    try {
      const formData = new FormData();
      formData.append("file", file, "avatar.jpg");
      const token = getToken();
      const response = await fetch(`${API_BASE}/api/auth/avatar`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const data = await response.json();
      if (data.success) {
        toast.success("Avatar updated");
      } else {
        // e.g. the accepted image types or the size limit
        toast.error(data.error || "Failed to upload avatar");
        setAvatarPreview(null);
      }
    } catch {
      toast.error("Failed to upload avatar");
      setAvatarPreview(null);
    }
  };

  const handleSaveProfile = async () => {
    if (!user || !name.trim()) return;
    setSavingProfile(true);
    try {
      const token = getToken();
      await fetch(`${API_BASE}/api/auth/profile`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ name: name.trim() }),
      });
      toast.success("Profile updated");
    } catch {
      toast.error("Failed to update profile");
    } finally {
      setSavingProfile(false);
    }
  };

  // Saves at once: there is no Save button to forget
  const handleDefaultVisibilityChange = async (value: DefaultVisibility) => {
    if (!user || value === defaultVisibility) return;
    const before = defaultVisibility;
    setDefaultVisibility(value);
    setSavingVisibility(true);
    try {
      await authApi.updateProfile({ defaultVisibility: value });
      await refreshUser();
      toast.success("Saved. Your new videos will use this setting");
    } catch {
      setDefaultVisibility(before);
      toast.error("Could not save. Your setting was not changed");
    } finally {
      setSavingVisibility(false);
    }
  };

  const handleSaveNotifications = () => {
    toast.success("Notification preferences updated");
  };

  const handleSaveRecording = () => {
    toast.success("Recording preferences updated");
  };

  const handleStoragePreferenceChange = (value: string) => {
    setStoragePreference(value);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_PREFERENCE_KEY, value);
      toast.success(
        value === "drive"
          ? "Recordings will be saved to Google Drive"
          : "Recordings will be saved to cloud storage (S3)",
      );
      window.dispatchEvent(new Event("storage"));
    }
  };

  const triggerAvatarSelect = () => {
    fileInputRef.current?.click();
  };

  return {
    user,
    name,
    setName,
    emailNotifications,
    setEmailNotifications,
    commentNotifications,
    setCommentNotifications,
    viewNotifications,
    setViewNotifications,
    defaultRecordingMode,
    setDefaultRecordingMode,
    defaultCameraEnabled,
    setDefaultCameraEnabled,
    avatarPreview,
    savingProfile,
    defaultVisibility,
    savingVisibility,
    handleDefaultVisibilityChange,
    storagePreference,
    s3Configured,
    googleConfigured,
    initials,
    fileInputRef,
    handleAvatarChange,
    handleSaveProfile,
    handleSaveNotifications,
    handleSaveRecording,
    handleStoragePreferenceChange,
    triggerAvatarSelect,
  };
}
