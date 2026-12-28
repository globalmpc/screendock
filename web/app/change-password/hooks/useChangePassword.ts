"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authApi } from "@/lib/api";
import { setToken, useAuth } from "@/lib/auth";

// Same rule as the server (lib/password.ts); the server has the final say
export const MIN_PASSWORD_LENGTH = 12;

export function useChangePassword() {
  const { user, refreshUser, logout } = useAuth();
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const forced = user?.mustChangePassword === true;

  const submit = async () => {
    setError(null);
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match");
      return;
    }
    setSaving(true);
    try {
      const response = await authApi.changePassword(currentPassword, newPassword);
      // The old token was ended with every other session
      setToken(response.data.token);
      await refreshUser();
      toast.success("Password changed. You were signed out everywhere else.");
      router.replace(forced ? "/home" : "/settings");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the password");
    } finally {
      setSaving(false);
    }
  };

  return {
    user,
    forced,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    error,
    saving,
    submit,
    logout,
    cancel: () => router.back(),
  };
}
