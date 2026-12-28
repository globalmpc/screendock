import { CloudUpload, AlertTriangle } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import type { ActiveUpload } from "@/lib/uploadStore";

interface VideoUploadingPanelProps {
  upload: ActiveUpload;
}

export function VideoUploadingPanel({ upload }: VideoUploadingPanelProps) {
  if (upload.status === "error") {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-4 rounded-xl border border-red-100 bg-red-50">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-100">
          <AlertTriangle className="h-6 w-6 text-red-500" />
        </div>
        <div className="text-center">
          <p className="font-semibold text-red-600">Upload failed</p>
          <p className="mt-1 text-sm text-red-500">
            {upload.errorMessage || "Something went wrong. Please record again."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-5 rounded-xl border border-violet-100 bg-violet-50/60">
      <div className="relative">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-100">
          <CloudUpload className="h-7 w-7 text-violet-600 animate-pulse" />
        </div>
      </div>
      <div className="w-full max-w-sm space-y-2 px-6 text-center">
        <p className="font-semibold text-violet-700">
          {upload.progress < 100 ? "Saving your video..." : "Almost done..."}
        </p>
        <Progress value={upload.progress} className="h-2" />
        <p className="text-sm text-muted-foreground">
          {upload.progress}% uploaded — you can edit the title while you wait
        </p>
      </div>
    </div>
  );
}
