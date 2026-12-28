"use client";

import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MIN_PASSWORD_LENGTH, useChangePassword } from "../hooks/useChangePassword";

export function ChangePasswordView() {
  const {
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
    cancel,
  } = useChangePassword();

  if (user && !user.hasPassword) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-semibold">No password to change</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your account signs in with Google, so there is no password here.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-full items-center justify-center py-12">
      <form
        className="w-full max-w-md space-y-5 rounded-2xl border border-gray-100 bg-white p-8 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50">
            <KeyRound className="h-5 w-5 text-violet-600" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">
              {forced ? "Choose your password" : "Change password"}
            </h1>
            <p className="text-sm text-muted-foreground">
              {forced
                ? "You signed in with a one-time password. Pick your own to continue."
                : user?.email}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="current-password">
            {forced ? "One-time password" : "Current password"}
          </Label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="new-password">New password</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <p className="text-xs text-muted-foreground">
            At least {MIN_PASSWORD_LENGTH} characters. A few words together work well.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirm new password</Label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={forced ? logout : cancel}
          >
            {forced ? "Sign out" : "Cancel"}
          </Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? "Saving..." : "Save password"}
          </Button>
        </div>
      </form>
    </div>
  );
}
