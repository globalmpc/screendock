"use client";

import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface CompanyAccountRequiredProps {
  onTryAnotherAccount: () => void;
}

// Shown when the viewer signed in with a non-company Google account.
// Deliberately renders no video data — no title, thumbnail or owner — and
// fixed copy only (nothing from the URL is ever shown).
export function CompanyAccountRequired({
  onTryAnotherAccount,
}: CompanyAccountRequiredProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-soft text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 mx-auto mb-5">
          <Building2 className="h-6 w-6 text-violet-600" />
        </div>
        <h2 className="text-lg font-bold">Company account required</h2>
        <p className="text-sm text-muted-foreground mt-1">
          This video is only available to people signed in with a company
          Google account.
        </p>
        <Button
          type="button"
          onClick={onTryAnotherAccount}
          className="mt-5 w-full rounded-xl bg-violet-600 hover:bg-violet-700"
        >
          Try another account
        </Button>
      </div>
    </div>
  );
}
