import { ShieldAlert } from "lucide-react";

export function ViewerRestriction() {
  return (
    <div className="flex flex-col items-center justify-center py-24 animate-fade-in">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-50 mb-5">
        <ShieldAlert className="h-7 w-7 text-amber-500" />
      </div>
      <h2 className="text-xl font-bold">Recording Not Available</h2>
      <p className="text-sm text-muted-foreground mt-2 text-center max-w-sm">
        Your account has Viewer access. Contact your admin to upgrade to Member
        to start recording videos.
      </p>
    </div>
  );
}
