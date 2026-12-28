"use client";

import React from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface PasswordGateProps {
  password: string;
  error: string | null;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
}

export function PasswordGate({
  password,
  error,
  onPasswordChange,
  onSubmit,
}: PasswordGateProps) {
  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-soft text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 mx-auto mb-5">
          <Lock className="h-6 w-6 text-violet-600" />
        </div>
        <h2 className="text-lg font-bold">Password Protected</h2>
        <p className="text-sm text-muted-foreground mt-1 mb-5">
          Enter the password to watch this video
        </p>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            type="password"
            placeholder="Enter password"
            value={password}
            onChange={(event) => onPasswordChange(event.target.value)}
            className="rounded-xl"
          />
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="w-full rounded-xl bg-violet-600 hover:bg-violet-700"
          >
            View Video
          </Button>
        </form>
      </div>
    </div>
  );
}
