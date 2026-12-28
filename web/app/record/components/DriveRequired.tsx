import Link from "next/link";
import { HardDrive } from "lucide-react";
import { Button } from "@/components/ui/button";

// Shown instead of the recorder on a Drive-only server while the user has no
// Google Drive connected: a recording made now would have nowhere to go
export function DriveRequired() {
  return (
    <div className="flex flex-col items-center justify-center py-24 animate-fade-in">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-50 mb-5">
        <HardDrive className="h-7 w-7 text-violet-500" />
      </div>
      <h2 className="text-xl font-bold">Connect Google Drive first</h2>
      <p className="text-sm text-muted-foreground mt-2 text-center max-w-sm">
        Recordings on this server are saved to your Google Drive. Connect it
        once in Settings, then come back to record.
      </p>
      <Button asChild className="mt-5">
        <Link href="/settings">Open Settings</Link>
      </Button>
    </div>
  );
}
