import { Skeleton } from "@/components/ui/skeleton";
import { ShareHeader } from "./ShareHeader";

export function ShareSkeleton() {
  return (
    <div className="min-h-screen bg-[#FAFAFA]">
      <ShareHeader />
      <div className="mx-auto max-w-6xl p-6">
        <Skeleton className="aspect-video w-full rounded-2xl" />
        <Skeleton className="mt-4 h-8 w-1/2 rounded-xl" />
      </div>
    </div>
  );
}
